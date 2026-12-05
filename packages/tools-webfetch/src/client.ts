import { parse } from 'node-html-parser'
import { assertSafeUrl, defaultResolveHostname } from './security.js'
import type { FetchedPage, WebFetchClientOptions, WebFetchDependencies } from './types.js'

export interface WebFetchInput {
  readonly url: string
  readonly maxBytes?: number
  readonly timeoutMs?: number
}

const DEFAULT_USER_AGENT = 'crawler-agent/0.1'
const DEFAULT_MAX_REDIRECTS = 5
const DEFAULT_MAX_BYTES = 1_000_000
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_ALLOWED_CONTENT_TYPES = ['text/html', 'application/xhtml+xml']

export class WebFetchClient {
  private readonly fetchImpl: typeof fetch
  private readonly resolveHostname: NonNullable<WebFetchDependencies['resolveHostname']>
  private readonly userAgent: string
  private readonly timeoutMs: number
  private readonly maxRedirects: number
  private readonly maxBytes: number
  private readonly allowedContentTypes: readonly string[]

  constructor(options: WebFetchClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.resolveHostname = options.resolveHostname ?? defaultResolveHostname
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
    this.allowedContentTypes = options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES
  }

  async fetchPage(input: WebFetchInput): Promise<FetchedPage> {
    const maxBytes = input.maxBytes ?? this.maxBytes
    const timeoutMs = input.timeoutMs ?? this.timeoutMs
    let current = normalizeUrl(input.url)
    const visited: string[] = []

    for (let redirectCount = 0; ; redirectCount++) {
      if (redirectCount > this.maxRedirects) {
        throw new Error(`too many redirects: ${this.maxRedirects}`)
      }
      const url = new URL(current)
      await assertSafeUrl(url, this.resolveHostname)
      visited.push(url.toString())

      const response = await this.fetchWithTimeout(url, timeoutMs)

      if (isRedirect(response.status)) {
        const location = response.headers.get('location')
        if (!location) {
          throw new Error(`redirect response missing location header`)
        }
        current = new URL(location, url).toString()
        continue
      }

      const contentType = response.headers.get('content-type') ?? undefined
      if (contentType && !this.isAllowedContentType(contentType)) {
        throw new Error(`unsupported content type: ${contentType}`)
      }
      const declaredLength = Number(response.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        throw new Error(`response exceeds size limit: ${declaredLength} bytes`)
      }

      const bodyBytes = new Uint8Array(await response.arrayBuffer())
      if (bodyBytes.byteLength > maxBytes) {
        throw new Error(`response exceeds size limit: ${bodyBytes.byteLength} bytes`)
      }

      const body = decodeBody(bodyBytes, contentType)
      const metadata = extractMetadata(body)
      const page: FetchedPage = {
        finalUrl: url.toString(),
        status: response.status,
        ...(contentType !== undefined ? { contentType } : {}),
        contentLength: bodyBytes.byteLength,
        body,
        ...metadata,
        redirects: visited.slice(0, -1),
      }
      return page
    }
  }

  private async fetchWithTimeout(url: URL, timeoutMs: number): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'user-agent': this.userAgent,
          accept: this.allowedContentTypes.join(', '),
        },
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`request timed out after ${timeoutMs}ms`)
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  private isAllowedContentType(contentType: string): boolean {
    const baseType = contentType.split(';')[0]?.trim().toLowerCase()
    if (!baseType) return false
    return this.allowedContentTypes.some((allowed) => allowed.toLowerCase() === baseType)
  }
}

function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('url must not be blank')
  }
  return trimmed
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function decodeBody(bytes: Uint8Array, contentType?: string): string {
  const charset = contentType
    ?.match(/charset=([^;]+)/i)?.[1]
    ?.trim()
    .replace(/["']/g, '')
  if (charset && charset.toLowerCase() !== 'utf-8') {
    try {
      return new TextDecoder(charset).decode(bytes)
    } catch {
      // fall through to utf-8
    }
  }
  return new TextDecoder().decode(bytes)
}

interface ExtractedMetadata {
  title?: string
  description?: string
  ogTitle?: string
  ogImage?: string
}

function extractMetadata(html: string): ExtractedMetadata {
  const root = parse(html)
  const title = root.querySelector('title')?.text.trim()
  const description =
    root.querySelector('meta[name="description"]')?.getAttribute('content') ??
    root.querySelector('meta[property="description"]')?.getAttribute('content')
  const ogTitle = root.querySelector('meta[property="og:title"]')?.getAttribute('content')
  const ogImage = root.querySelector('meta[property="og:image"]')?.getAttribute('content')

  const metadata: ExtractedMetadata = {}
  if (title) metadata.title = title
  if (description) metadata.description = description
  if (ogTitle) metadata.ogTitle = ogTitle
  if (ogImage) metadata.ogImage = ogImage
  return metadata
}
