import { createHash } from 'node:crypto'
import type { LookupFunction } from 'node:net'
import { createTimingBreakdown } from '@crawler-agent/core/index.js'
import type { TimingStage } from '@crawler-agent/core/index.js'
import { parse } from 'node-html-parser'
import { Agent, fetch as undiciFetch, type Response as UndiciResponse } from 'undici'
import { WebFetchError } from './errors.js'
import { extractContent } from './extract.js'
import { classifyWebFetchFailure } from './failure-policy.js'
import { parseLinks } from './parse.js'
import { defaultResolveHostname, resolveSafeAddress, type ResolvedAddress } from './security.js'
import { detectContentKind, projectStructuredContent } from './structured-content.js'
import type {
  FetchedLink,
  FetchedPage,
  StructuredContentSummary,
  WebFetchClientOptions,
  WebFetchDependencies,
  WebFetchDiagnosticStatus,
  WebFetchDiagnostics,
  WebFetchFunction,
  WebFetchRedirectHop,
  WebFetchResponseMetadata,
  WebFetchRequestGuard,
} from './types.js'

export interface WebFetchInput {
  readonly url: string
  readonly maxBytes?: number
  readonly softMaxBytes?: number
  readonly maxResponseBytes?: number
  readonly allowPartial?: boolean
  readonly timeoutMs?: number
  readonly maxRedirects?: number
  readonly requestGuard?: WebFetchRequestGuard
}

const DEFAULT_USER_AGENT = 'crawler-agent/0.1'
const DEFAULT_MAX_REDIRECTS = 5
const DEFAULT_MAX_BYTES = 1_000_000
const DEFAULT_MAX_RESPONSE_BYTES = 2_000_000
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_ALLOWED_CONTENT_TYPES = [
  'text/html',
  'application/xhtml+xml',
  'application/json',
  'text/plain',
  'text/csv',
  'application/xml',
  'text/xml',
]

export class WebFetchClient {
  private readonly fetchImpl: WebFetchFunction
  private readonly resolveHostname: NonNullable<WebFetchDependencies['resolveHostname']>
  private readonly userAgent: string
  private readonly timeoutMs: number
  private readonly maxRedirects: number
  private readonly maxBytes: number
  private readonly maxResponseBytes: number
  private readonly allowedContentTypes: readonly string[]

  constructor(options: WebFetchClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? (undiciFetch as WebFetchFunction)
    this.resolveHostname = options.resolveHostname ?? defaultResolveHostname
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
    this.maxResponseBytes =
      options.maxResponseBytes ??
      (options.maxBytes !== undefined ? options.maxBytes : DEFAULT_MAX_RESPONSE_BYTES)
    this.allowedContentTypes = options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES
  }

  async fetchPage(input: WebFetchInput): Promise<FetchedPage> {
    const allowPartial = input.allowPartial === true
    const softMaxBytes = allowPartial ? normalizeOptionalLimit(input.softMaxBytes) : undefined
    const maxBytes = allowPartial
      ? (normalizeOptionalLimit(input.maxResponseBytes) ?? this.maxResponseBytes)
      : (normalizeOptionalLimit(input.maxBytes) ?? this.maxBytes)
    const timeoutMs = input.timeoutMs ?? this.timeoutMs
    const maxRedirects =
      input.maxRedirects === undefined || !Number.isFinite(input.maxRedirects)
        ? this.maxRedirects
        : Math.max(0, Math.min(this.maxRedirects, Math.floor(input.maxRedirects)))
    const visited: string[] = []
    const redirectHops: WebFetchRedirectHop[] = []
    const durations = emptyTimingDurations()
    let latestStatusCode: number | undefined
    let latestContentType: string | undefined
    let rawBytes = 0
    let parseInputBytes = 0
    let parsedBytes = 0
    let hardLimitExceeded = false
    let current = ''
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      current = normalizeUrl(input.url)
      for (let redirectCount = 0; ; redirectCount++) {
        throwIfTimedOut(controller.signal, timeoutMs)
        if (redirectCount > maxRedirects) {
          throw new WebFetchError('too-many-redirects', `too many redirects: ${maxRedirects}`)
        }
        let url: URL
        try {
          url = new URL(current)
        } catch (cause) {
          throw new WebFetchError('invalid-url', `invalid URL: ${current}`, { cause })
        }
        if (input.requestGuard !== undefined) {
          await abortable(Promise.resolve(input.requestGuard(url)), controller.signal)
        }
        throwIfTimedOut(controller.signal, timeoutMs)
        let address: ResolvedAddress
        const dnsStartedAt = performance.now()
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
        } finally {
          durations.dns += Math.max(0, performance.now() - dnsStartedAt)
        }
        visited.push(url.toString())
        const dispatcher = createPinnedDispatcher(address)

        try {
          const requestStartedAt = performance.now()
          let response: UndiciResponse
          try {
            const responsePromise = Promise.resolve(
              this.fetchImpl(url, {
                method: 'GET',
                redirect: 'manual',
                headers: {
                  'user-agent': this.userAgent,
                  accept: this.allowedContentTypes.join(', '),
                },
                signal: controller.signal,
                dispatcher,
              }),
            ).then((lateResponse) => {
              if (controller.signal.aborted) {
                cancelBody(lateResponse)
              }
              return lateResponse
            })
            response = await abortable(responsePromise, controller.signal)
          } finally {
            durations.ttfb += Math.max(0, performance.now() - requestStartedAt)
          }
          latestStatusCode = response.status
          if (controller.signal.aborted) {
            cancelBody(response)
            throw createTimeoutError(timeoutMs, controller.signal.reason)
          }

          if (isRedirect(response.status)) {
            const location = response.headers.get('location')
            if (!location) {
              cancelBody(response)
              throw new WebFetchError(
                'redirect-missing-location',
                'redirect response missing location header',
              )
            }
            cancelBody(response)
            try {
              const nextUrl = new URL(location, url).toString()
              redirectHops.push({ status: response.status, location: nextUrl })
              current = nextUrl
            } catch (cause) {
              throw new WebFetchError('invalid-url', `invalid redirect location: ${location}`, {
                cause,
              })
            }
            continue
          }

          const contentType = response.headers.get('content-type') ?? undefined
          latestContentType = contentType
          const isSuccessful = response.status >= 200 && response.status < 300
          if (isSuccessful && contentType && !this.isAllowedContentType(contentType)) {
            cancelBody(response)
            throw new WebFetchError(
              'unsupported-content-type',
              `unsupported content type: ${contentType}`,
            )
          }
          const declaredLength = Number(response.headers.get('content-length') ?? '0')
          let declaredLengthExceeded = false
          if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
            if (!allowPartial) {
              cancelBody(response)
              throw new WebFetchError(
                'response-too-large',
                `response exceeds size limit: ${declaredLength} bytes`,
              )
            }
            declaredLengthExceeded = true
          }

          const downloadStartedAt = performance.now()
          const readResult = await readBodyWithLimit(
            response,
            maxBytes,
            controller.signal,
            allowPartial,
          )
          durations.download += Math.max(0, performance.now() - downloadStartedAt)
          const bodyBytes = readResult.bytes
          hardLimitExceeded = declaredLengthExceeded || readResult.exceeded
          rawBytes = readResult.totalBytes
          parseInputBytes = bodyBytes.byteLength

          const parseStartedAt = performance.now()
          const body = decodeBody(bodyBytes, contentType)
          const contentKind = detectContentKind(contentType)
          const softLimitExceeded =
            softMaxBytes !== undefined &&
            (bodyBytes.byteLength > softMaxBytes || declaredLength > softMaxBytes)
          const partial = hardLimitExceeded || softLimitExceeded
          const truncationReason = hardLimitExceeded
            ? 'hard-size-limit'
            : softLimitExceeded
              ? 'soft-size-limit'
              : undefined
          let metadata: ExtractedMetadata = {}
          let text = ''
          let links: readonly FetchedLink[] = []
          let structuredSummary: StructuredContentSummary | undefined
          if (contentKind === 'html') {
            const parseLimit = Math.max(1_000_000, body.length)
            metadata = extractMetadata(body)
            text = extractContent({ html: body, maxHtmlLength: parseLimit })
            links = parseLinks({
              html: body,
              baseUrl: url.toString(),
              maxHtmlLength: parseLimit,
            })
          } else {
            const projection = projectStructuredContent(contentKind, body)
            if (!projection.valid) {
              if (!hardLimitExceeded) {
                throw new WebFetchError(
                  'parse-error',
                  `failed to parse ${contentKind} content: ${projection.parseError ?? 'invalid content'}`,
                )
              }
              text = body
              structuredSummary = { kind: contentKind }
            } else {
              text = projection.text
              structuredSummary = projection.summary
            }
          }
          durations.parse += Math.max(0, performance.now() - parseStartedAt)
          parsedBytes = Buffer.byteLength(text, 'utf8')

          const status: WebFetchDiagnosticStatus = hardLimitExceeded
            ? 'response-too-large'
            : !isSuccessful
              ? 'http-error'
              : bodyBytes.byteLength === 0
                ? 'empty-body'
                : 'succeeded'
          const failure =
            status === 'succeeded' ? undefined : classifyWebFetchFailure(status, response.status)
          const contentDigest = createContentDigest(bodyBytes)
          const responseMetadata = createResponseMetadata(response, body, url, contentType)
          const page: FetchedPage = {
            finalUrl: url.toString(),
            status: response.status,
            ...(contentType !== undefined ? { contentType } : {}),
            contentLength: bodyBytes.byteLength,
            body,
            ...(contentKind === 'html' ? { html: body } : {}),
            text,
            links,
            artifactRef: `webfetch:${contentDigest}`,
            contentDigest,
            contentKind,
            ...(partial
              ? {
                  partial: true,
                  truncated: true,
                  ...(truncationReason === undefined ? {} : { truncationReason }),
                }
              : {}),
            ...(structuredSummary === undefined ? {} : { structuredSummary }),
            ...metadata,
            redirects: visited.slice(0, -1),
            ...(redirectHops.length === 0 ? {} : { redirectHops }),
            ...(responseMetadata === undefined ? {} : { responseMetadata }),
            diagnostics: createWebFetchDiagnostics({
              status,
              ...(status === 'succeeded' ? {} : { errorCode: status }),
              statusCode: response.status,
              ...(contentType === undefined ? {} : { contentType }),
              contentKind,
              ...(failure === undefined
                ? {}
                : {
                    failureKind: failure.failureKind,
                    retryable: failure.retryable,
                    actionHint: failure.actionHint,
                  }),
              ...(partial
                ? {
                    partial: true,
                    truncated: true,
                    ...(truncationReason === undefined ? {} : { truncationReason }),
                  }
                : {}),
              redirectCount: Math.max(0, visited.length - 1),
              rawBytes,
              parseInputBytes,
              parsedBytes,
              durations,
            }),
          }
          throwIfTimedOut(controller.signal, timeoutMs)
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
          await closeDispatcher(dispatcher, controller.signal)
        }
      }
    } catch (error) {
      const normalized =
        controller.signal.aborted && !isTimeoutError(error)
          ? createTimeoutError(timeoutMs, error)
          : error
      if (normalized instanceof WebFetchError) {
        const statusCode = normalized.diagnostics?.statusCode ?? latestStatusCode
        const failure = classifyWebFetchFailure(normalized.code, statusCode)
        throw withDiagnostics(
          normalized,
          createWebFetchDiagnostics({
            status: normalized.code,
            errorCode: normalized.code,
            ...(statusCode === undefined ? {} : { statusCode }),
            ...(latestContentType === undefined ? {} : { contentType: latestContentType }),
            ...(latestContentType === undefined
              ? {}
              : { contentKind: detectContentKind(latestContentType) }),
            failureKind: failure.failureKind,
            retryable: failure.retryable,
            actionHint: failure.actionHint,
            redirectCount: Math.max(0, visited.length - 1),
            rawBytes,
            parseInputBytes,
            parsedBytes,
            durations,
          }),
        )
      }
      const failure = classifyWebFetchFailure('network-error')
      throw withDiagnostics(
        new WebFetchError('network-error', errorMessage(normalized), { cause: normalized }),
        createWebFetchDiagnostics({
          status: 'network-error',
          errorCode: 'network-error',
          failureKind: failure.failureKind,
          retryable: failure.retryable,
          actionHint: failure.actionHint,
          redirectCount: Math.max(0, visited.length - 1),
          rawBytes,
          parseInputBytes,
          parsedBytes,
          durations,
        }),
      )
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

function cancelBody(response: UndiciResponse): void {
  try {
    void response.body?.cancel().catch(() => undefined)
  } catch {
    // The body may already be locked or closed.
  }
}

async function closeDispatcher(dispatcher: Agent, signal: AbortSignal): Promise<void> {
  const closing = Promise.resolve()
    .then(() => dispatcher.close())
    .catch(() => undefined)
  if (signal.aborted) {
    void closing
    return
  }
  try {
    await abortable(closing, signal)
  } catch {
    // The deadline wins; the close operation continues in the background.
  }
}

interface LimitedBodyRead {
  readonly bytes: Uint8Array
  readonly exceeded: boolean
  readonly totalBytes: number
}

async function readBodyWithLimit(
  response: UndiciResponse,
  maxBytes: number,
  signal: AbortSignal,
  allowPartial: boolean,
): Promise<LimitedBodyRead> {
  if (!response.body) {
    if (signal.aborted) throw new Error('request aborted')
    return { bytes: new Uint8Array(), exceeded: false, totalBytes: 0 }
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  let keptBytes = 0
  let exceeded = false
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
      const { done, value } = await abortable(reader.read(), signal)
      if (done) break
      totalBytes += value.byteLength
      const remaining = maxBytes - keptBytes
      if (value.byteLength <= remaining) {
        chunks.push(value)
        keptBytes += value.byteLength
        continue
      }
      if (remaining > 0) {
        chunks.push(value.subarray(0, remaining))
        keptBytes += remaining
      }
      if (!allowPartial) {
        await reader.cancel().catch(() => undefined)
        throw new WebFetchError(
          'response-too-large',
          `response exceeds size limit: ${totalBytes} bytes`,
        )
      }
      exceeded = true
      await reader.cancel().catch(() => undefined)
      break
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  if (signal.aborted) {
    throw new Error('request aborted')
  }

  const body = new Uint8Array(keptBytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes: body, exceeded, totalBytes }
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

interface TimingDurations {
  dns: number
  connect: number
  ttfb: number
  download: number
  parse: number
}

function emptyTimingDurations(): TimingDurations {
  return { dns: 0, connect: 0, ttfb: 0, download: 0, parse: 0 }
}

function createWebFetchDiagnostics(input: {
  readonly status: WebFetchDiagnosticStatus
  readonly errorCode?: WebFetchDiagnosticStatus
  readonly statusCode?: number
  readonly contentType?: string
  readonly contentKind?: WebFetchDiagnostics['contentKind']
  readonly failureKind?: WebFetchDiagnostics['failureKind']
  readonly retryable?: boolean
  readonly actionHint?: string
  readonly partial?: boolean
  readonly truncated?: boolean
  readonly truncationReason?: string
  readonly redirectCount: number
  readonly rawBytes: number
  readonly parseInputBytes: number
  readonly parsedBytes: number
  readonly durations: TimingDurations
}): WebFetchDiagnostics {
  const stages: readonly { stage: TimingStage; durationMs: number }[] = [
    { stage: 'dns', durationMs: input.durations.dns },
    { stage: 'connect', durationMs: input.durations.connect },
    { stage: 'ttfb', durationMs: input.durations.ttfb },
    { stage: 'download', durationMs: input.durations.download },
    { stage: 'parse', durationMs: input.durations.parse },
  ]
  return {
    status: input.status,
    ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
    ...(input.statusCode === undefined ? {} : { statusCode: input.statusCode }),
    ...(input.contentType === undefined ? {} : { contentType: input.contentType }),
    ...(input.contentKind === undefined ? {} : { contentKind: input.contentKind }),
    ...(input.failureKind === undefined ? {} : { failureKind: input.failureKind }),
    ...(input.retryable === undefined ? {} : { retryable: input.retryable }),
    ...(input.actionHint === undefined ? {} : { actionHint: input.actionHint }),
    ...(input.partial === undefined ? {} : { partial: input.partial }),
    ...(input.truncated === undefined ? {} : { truncated: input.truncated }),
    ...(input.truncationReason === undefined ? {} : { truncationReason: input.truncationReason }),
    redirectCount: input.redirectCount,
    rawBytes: input.rawBytes,
    parseInputBytes: input.parseInputBytes,
    parsedBytes: input.parsedBytes,
    timings: createTimingBreakdown(stages),
  }
}

function withDiagnostics(error: WebFetchError, diagnostics: WebFetchDiagnostics): WebFetchError {
  if (error.diagnostics !== undefined) {
    return error
  }
  return new WebFetchError(error.code, error.message, {
    cause: error.cause,
    diagnostics,
  })
}

function createContentDigest(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function normalizeOptionalLimit(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined
  }
  return Math.max(0, Math.floor(value))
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

function createResponseMetadata(
  response: UndiciResponse,
  body: string,
  url: URL,
  contentType: string | undefined,
): WebFetchResponseMetadata | undefined {
  const contentLanguage = safeResponseHeader(response.headers.get('content-language'))
  const etag = safeResponseHeader(response.headers.get('etag'))
  const lastModified = safeResponseHeader(response.headers.get('last-modified'))
  const vary = parseVary(response.headers.get('vary'))
  const canonical =
    contentType !== undefined && contentType.toLowerCase().includes('html')
      ? extractCanonical(body, url)
      : undefined
  const metadata: WebFetchResponseMetadata = {
    ...(contentType === undefined ? {} : { contentType }),
    ...(contentLanguage === undefined ? {} : { contentLanguage }),
    ...(etag === undefined ? {} : { etag }),
    ...(lastModified === undefined ? {} : { lastModified }),
    ...(vary === undefined ? {} : { vary }),
    ...(canonical === undefined ? {} : { canonical }),
  }
  return Object.keys(metadata).length === 0 ? undefined : metadata
}

function safeResponseHeader(value: string | null): string | undefined {
  const trimmed = value?.trim()
  if (trimmed === undefined || trimmed.length === 0) {
    return undefined
  }
  return trimmed.slice(0, 1_024)
}

function parseVary(value: string | null): readonly string[] | undefined {
  const vary = safeResponseHeader(value)
  if (vary === undefined) {
    return undefined
  }
  const values = vary
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 20)
  return values.length === 0 ? undefined : values
}

function extractCanonical(html: string, baseUrl: URL): string | undefined {
  const root = parse(html)
  for (const link of root.querySelectorAll('link')) {
    const rel = link.getAttribute('rel')
    if (rel === undefined || !rel.toLowerCase().split(/\s+/u).includes('canonical')) {
      continue
    }
    const href = link.getAttribute('href')?.trim()
    if (href === undefined || href.length === 0) {
      return undefined
    }
    try {
      return new URL(href, baseUrl).toString()
    } catch {
      return href
    }
  }
  return undefined
}
