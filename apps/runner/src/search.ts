import { DuckDuckGoClient, TavilyClient } from '@crawler-agent/tools-websearch/index.js'
import type {
  WebSearchClient,
  WebSearchInput,
  WebSearchOutput,
} from '@crawler-agent/tools-websearch/index.js'

const DEFAULT_BING_TIMEOUT_MS = 5_000
const DEFAULT_DUCKDUCKGO_TIMEOUT_MS = 3_000
const DEFAULT_MAX_RESULTS = 5

export interface BingRssClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
  readonly timeoutMs?: number
}

export interface RunnerSearchClientOptions extends BingRssClientOptions {
  readonly duckDuckGoTimeoutMs?: number
}

export interface RunnerSearchBackend {
  readonly name: string
  readonly client: WebSearchClient
  readonly timeoutMs?: number
}

export class BingRssClient implements WebSearchClient {
  private readonly fetchImpl: typeof fetch
  private readonly baseUrl: string
  private readonly timeoutMs: number

  constructor(options: BingRssClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.baseUrl = options.baseUrl ?? 'https://www.bing.com/search'
    this.timeoutMs = options.timeoutMs ?? DEFAULT_BING_TIMEOUT_MS
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    const query = input.query.trim()
    if (!query) {
      throw new Error('query must not be blank')
    }

    const url = new URL(this.baseUrl)
    url.searchParams.set('format', 'rss')
    url.searchParams.set('q', query)
    const maxResults = normalizeMaxResults(input.maxResults)
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)

    try {
      const response = await this.fetchImpl(url, {
        headers: { accept: 'application/rss+xml, application/xml, text/xml' },
        signal: controller.signal,
      })
      if (!response.ok) {
        throw new Error(`Bing RSS request failed: HTTP ${response.status}`)
      }
      const xml = await response.text()
      return {
        provider: 'bing-rss',
        query,
        results: parseRssItems(xml).slice(0, maxResults),
      }
    } catch (error) {
      if (timedOut) {
        throw new Error(`Bing RSS request timed out after ${this.timeoutMs}ms`)
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

export class FallbackWebSearchClient implements WebSearchClient {
  constructor(private readonly backends: readonly RunnerSearchBackend[]) {
    if (backends.length === 0) {
      throw new Error('FallbackWebSearchClient requires at least one backend')
    }
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    const query = input.query.trim()
    if (!query) {
      throw new Error('query must not be blank')
    }

    const failures: string[] = []
    let emptyOutput: WebSearchOutput | undefined
    for (const backend of this.backends) {
      try {
        const output = await withTimeout(
          backend.client.search({ ...input, query }),
          backend.timeoutMs ?? 5_000,
          `${backend.name} timed out`,
        )
        if (output.results.length > 0) {
          return failures.length === 0 ? output : { ...output, failures }
        }
        emptyOutput ??= output
        failures.push(`${backend.name}: no results`)
      } catch (error) {
        failures.push(`${backend.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (emptyOutput !== undefined) {
      return { ...emptyOutput, failures }
    }
    throw new Error(`all websearch backends failed: ${failures.join('; ')}`)
  }
}

export function createRunnerSearchClient(
  env: NodeJS.ProcessEnv,
  options: RunnerSearchClientOptions = {},
): WebSearchClient {
  const backends: RunnerSearchBackend[] = []
  const tavilyKey = env.TAVILY_API_KEY?.trim()
  if (tavilyKey) {
    backends.push({ name: 'tavily', client: new TavilyClient({ apiKey: tavilyKey }) })
  }

  backends.push({
    name: 'bing-rss',
    client: new BingRssClient(options),
    timeoutMs: options.timeoutMs ?? DEFAULT_BING_TIMEOUT_MS,
  })
  backends.push({
    name: 'duckduckgo',
    client: new DuckDuckGoClient(
      options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl },
    ),
    timeoutMs: options.duckDuckGoTimeoutMs ?? DEFAULT_DUCKDUCKGO_TIMEOUT_MS,
  })

  return new FallbackWebSearchClient(backends)
}

function parseRssItems(xml: string): WebSearchOutput['results'] {
  const results: WebSearchOutput['results'] = []
  const itemPattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  for (const match of xml.matchAll(itemPattern)) {
    const body = match[1]
    if (!body) continue
    const title = extractElement(body, 'title')
    const url = extractElement(body, 'link')
    if (!title || !url) continue
    const description = extractElement(body, 'description')
    results.push({
      title,
      url,
      ...(description ? { snippet: description } : {}),
    })
  }
  return results
}

function extractElement(xml: string, name: string): string {
  const pattern = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i')
  const match = xml.match(pattern)
  return match?.[1] === undefined ? '' : decodeXml(stripCdata(match[1])).trim()
}

function stripCdata(value: string): string {
  const match = value.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/)
  return match?.[1] ?? value
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, decimal: string) =>
      String.fromCodePoint(Number.parseInt(decimal, 10)),
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function normalizeMaxResults(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_MAX_RESULTS
  return Math.max(1, Math.min(10, Math.round(value)))
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
