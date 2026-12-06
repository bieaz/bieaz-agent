import type { LookupFunction } from 'node:net'
import { parse } from 'node-html-parser'
import { Agent, fetch as undiciFetch, type Response as UndiciResponse } from 'undici'
import { WebFetchError } from './errors.js'
import { defaultResolveHostname, resolveSafeAddress, type ResolvedAddress } from './security.js'
import type {
  FetchedPage,
  WebFetchClientOptions,
  WebFetchDependencies,
  WebFetchFunction,
  WebFetchRequestGuard,
} from './types.js'

export interface WebFetchInput {
  readonly url: string
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly requestGuard?: WebFetchRequestGuard
}

const DEFAULT_USER_AGENT = 'crawler-agent/0.1'
const DEFAULT_MAX_REDIRECTS = 5
const DEFAULT_MAX_BYTES = 1_000_000
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_ALLOWED_CONTENT_TYPES = ['text/html', 'application/xhtml+xml']

export class WebFetchClient {
  private readonly fetchImpl: WebFetchFunction
  private readonly resolveHostname: NonNullable<WebFetchDependencies['resolveHostname']>
  private readonly userAgent: string
  private readonly timeoutMs: number
  private readonly maxRedirects: number
  private readonly maxBytes: number
  private readonly allowedContentTypes: readonly string[]

  constructor(options: WebFetchClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? (undiciFetch as WebFetchFunction)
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
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      for (let redirectCount = 0; ; redirectCount++) {
        throwIfTimedOut(controller.signal, timeoutMs)
        if (redirectCount > this.maxRedirects) {
          throw new WebFetchError('too-many-redirects', `too many redirects: ${this.maxRedirects}`)
        }
        let url: URL
        try {
          url = new URL(current)
        } catch (cause) {
          throw new WebFetchError('invalid-url', `invalid URL: ${current}`, { cause })
        }
        await input.requestGuard?.(url)
        throwIfTimedOut(controller.signal, timeoutMs)
        let address: ResolvedAddress
        try {
          address = await abortable(
            resolveSafeAddress(url, this.resolveHostname),
            controller.signal,
          )
          throwIfTimedOut(controller.signal, timeoutMs)
        } catch (error) {
          if (controller.signal.aborted) {
            throw createTimeoutError(timeoutMs, error)
          }
          if (error instanceof WebFetchError) {
            throw error
          }
          throw new WebFetchError('network-error', errorMessage(error), { cause: error })
        }
        visited.push(url.toString())
        const dispatcher = createPinnedDispatcher(address)

        try {
          const response = await this.fetchImpl(url, {
            method: 'GET',
            redirect: 'manual',
            headers: {
              'user-agent': this.userAgent,
              accept: this.allowedContentTypes.join(', '),
            },
            signal: controller.signal,
            dispatcher,
          })
          if (controller.signal.aborted) {
            await cancelBody(response)
            throw createTimeoutError(timeoutMs, controller.signal.reason)
          }

          if (isRedirect(response.status)) {
            const location = response.headers.get('location')
            if (!location) {
              await cancelBody(response)
              throw new WebFetchError(
                'redirect-missing-location',
                'redirect response missing location header',
              )
            }
            await cancelBody(response)
            try {
              current = new URL(location, url).toString()
            } catch (cause) {
              throw new WebFetchError('invalid-url', `invalid redirect location: ${location}`, {
                cause,
              })
            }
            continue
          }

          const contentType = response.headers.get('content-type') ?? undefined
          const isSuccessful = response.status >= 200 && response.status < 300
          if (isSuccessful && contentType && !this.isAllowedContentType(contentType)) {
            await cancelBody(response)
            throw new WebFetchError(
              'unsupported-content-type',
              `unsupported content type: ${contentType}`,
            )
          }
          const declaredLength = Number(response.headers.get('content-length') ?? '0')
          if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
            await cancelBody(response)
            throw new WebFetchError(
              'response-too-large',
              `response exceeds size limit: ${declaredLength} bytes`,
            )
          }

          const bodyBytes = await readBodyWithLimit(response, maxBytes, controller.signal)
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
        } catch (error) {
          if (controller.signal.aborted) {
            throw createTimeoutError(timeoutMs, error)
          }
          if (error instanceof WebFetchError) {
            throw error
          }
          throw new WebFetchError('network-error', errorMessage(error), { cause: error })
        } finally {
          await dispatcher.close()
        }
      }
    } catch (error) {
      if (controller.signal.aborted && !isTimeoutError(error)) {
        throw createTimeoutError(timeoutMs, error)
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

export function createPinnedLookup(address: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: address.address, family: address.family }])
      return
    }
    callback(null, address.address, address.family)
  }
}

function createPinnedDispatcher(address: ResolvedAddress): Agent {
  return new Agent({
    connect: {
      lookup: createPinnedLookup(address),
    },
  })
}

async function cancelBody(response: UndiciResponse): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // The body may already be locked or closed.
  }
}

async function readBodyWithLimit(
  response: UndiciResponse,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (!response.body) {
    if (signal.aborted) throw new Error('request aborted')
    return new Uint8Array()
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', onAbort, { once: true })

  try {
    if (signal.aborted) {
      await reader.cancel().catch(() => undefined)
      throw new Error('request aborted')
    }

    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new WebFetchError(
          'response-too-large',
          `response exceeds size limit: ${totalBytes} bytes`,
        )
      }
      chunks.push(value)
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  if (signal.aborted) {
    throw new Error('request aborted')
  }

  const body = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new WebFetchError('invalid-url', 'url must not be blank')
  }
  return trimmed
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)

  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function createTimeoutError(timeoutMs: number, cause: unknown): WebFetchError {
  return new WebFetchError('timeout', `request timed out after ${timeoutMs}ms`, { cause })
}

function throwIfTimedOut(signal: AbortSignal, timeoutMs: number): void {
  if (signal.aborted) throw createTimeoutError(timeoutMs, signal.reason)
}

function isTimeoutError(error: unknown): error is WebFetchError {
  return error instanceof WebFetchError && error.code === 'timeout'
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
