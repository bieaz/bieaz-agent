import type { ToolRunState } from '@crawler-agent/core/index.js'
import { canonicalizeToolUrl } from '@crawler-agent/core/index.js'
import type { PageQualityStatus } from './page-quality.js'
import type { FetchedPage } from './types.js'

export interface FirecrawlFallbackOptions {
  readonly apiKey: string
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly maxCallsPerRun?: number
  readonly fetchImpl?: typeof fetch
}

export interface FirecrawlFallback {
  readonly name: 'firecrawl'
  shouldAttempt(input: {
    readonly runState: ToolRunState | undefined
    readonly url: string
    readonly pageQualityStatus: PageQualityStatus | undefined
  }): boolean
  scrape(input: {
    readonly runState: ToolRunState | undefined
    readonly url: string
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
  }): Promise<FetchedPage>
}

const DEFAULT_BASE_URL = 'https://api.firecrawl.dev/v2/scrape'
const DEFAULT_TIMEOUT_MS = 45_000
const DEFAULT_MAX_CALLS_PER_RUN = 3
const MAX_MARKDOWN_BYTES = 1_000_000

const FALLBACK_QUALITY_STATUSES = new Set<PageQualityStatus>([
  'empty',
  'captcha',
  'anti-bot',
  'login-required',
])

const runCalls = new WeakMap<ToolRunState, number>()
const attemptedUrls = new WeakMap<ToolRunState, Set<string>>()

export function createFirecrawlFallback(options: FirecrawlFallbackOptions): FirecrawlFallback {
  const apiKey = options.apiKey.trim()
  if (apiKey.length === 0) {
    throw new Error('FIRECRAWL_API_KEY is required')
  }
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxCallsPerRun = Math.max(
    1,
    Math.floor(options.maxCallsPerRun ?? DEFAULT_MAX_CALLS_PER_RUN),
  )
  const fetchImpl = options.fetchImpl ?? fetch

  return {
    name: 'firecrawl',
    shouldAttempt({ runState, url, pageQualityStatus }) {
      if (pageQualityStatus === undefined || !FALLBACK_QUALITY_STATUSES.has(pageQualityStatus)) {
        return false
      }
      if (!/^https?:\/\//iu.test(url.trim())) return false
      if (runState === undefined) return true
      const canonical = canonicalizeToolUrl(url)
      if (attemptedUrls.get(runState)?.has(canonical) === true) return false
      return (runCalls.get(runState) ?? 0) < maxCallsPerRun
    },
    async scrape({ runState, url, timeoutMs: inputTimeoutMs, signal }) {
      if (runState !== undefined) {
        const canonical = canonicalizeToolUrl(url)
        let attempted = attemptedUrls.get(runState)
        if (attempted === undefined) {
          attempted = new Set<string>()
          attemptedUrls.set(runState, attempted)
        }
        attempted.add(canonical)
        runCalls.set(runState, (runCalls.get(runState) ?? 0) + 1)
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), inputTimeoutMs ?? timeoutMs)
      const onAbort = (): void => controller.abort()
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        const response = await fetchImpl(baseUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            url,
            formats: ['markdown'],
            timeout: inputTimeoutMs ?? timeoutMs,
          }),
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error(`firecrawl scrape failed with HTTP ${String(response.status)}`)
        }
        const payload = (await response.json()) as {
          success?: boolean
          data?: { markdown?: string; metadata?: { title?: string; sourceURL?: string } }
        }
        const markdown = payload.data?.markdown
        if (
          payload.success !== true ||
          typeof markdown !== 'string' ||
          markdown.trim().length === 0
        ) {
          throw new Error('firecrawl scrape returned no usable content')
        }
        const bounded =
          Buffer.byteLength(markdown, 'utf8') > MAX_MARKDOWN_BYTES
            ? markdown.slice(0, MAX_MARKDOWN_BYTES)
            : markdown
        const title = payload.data?.metadata?.title
        const finalUrl = payload.data?.metadata?.sourceURL ?? url
        // Wrap markdown as preformatted text so the existing HTML snapshot pipeline
        // (segments, extraction, projection) keeps working without a new content kind.
        const html = `<html><head>${
          title === undefined ? '' : `<title>${escapeHtml(title)}</title>`
        }</head><body><main><pre>${escapeHtml(bounded)}</pre></main></body></html>`
        return {
          finalUrl,
          status: 200,
          contentType: 'text/html',
          contentLength: Buffer.byteLength(html, 'utf8'),
          body: html,
          html,
          text: bounded,
          links: [],
          contentKind: 'html',
          redirects: [],
          ...(title === undefined ? {} : { title }),
        }
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
    },
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
}
