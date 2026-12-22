import type { TimingBreakdown } from '@crawler-agent/core/index.js'
import type { RequestInit as UndiciRequestInit, Response as UndiciResponse } from 'undici'

export type WebFetchRequestInit = UndiciRequestInit

export type WebFetchFunction = (input: URL, init: WebFetchRequestInit) => Promise<UndiciResponse>

export type WebFetchRequestGuard = (url: URL) => void | Promise<void>

export interface WebFetchDependencies {
  readonly fetchImpl?: WebFetchFunction
  readonly resolveHostname?: (
    hostname: string,
  ) => Promise<readonly { address: string; family: number }[]>
}

export type WebFetchContentKind = 'html' | 'json' | 'xml' | 'text' | 'csv'

export type WebFetchFailureKind = 'deterministic' | 'transient'

export interface WebFetchRedirectHop {
  readonly status: number
  readonly location: string
}

export interface WebFetchResponseMetadata {
  readonly contentType?: string
  readonly contentLanguage?: string
  readonly etag?: string
  readonly lastModified?: string
  readonly vary?: readonly string[]
  readonly canonical?: string
}

export interface StructuredContentSummary {
  readonly kind: Exclude<WebFetchContentKind, 'html'>
  readonly rootType?: 'object' | 'array' | 'value'
  readonly keys?: readonly string[]
  readonly itemCount?: number
  readonly lineCount?: number
  readonly rootTag?: string
  readonly header?: string
}

export interface WebFetchClientOptions extends WebFetchDependencies {
  readonly userAgent?: string
  readonly timeoutMs?: number
  readonly maxRedirects?: number
  readonly maxBytes?: number
  readonly maxResponseBytes?: number
  readonly allowedContentTypes?: readonly string[]
}

export type WebFetchDiagnosticStatus =
  | 'succeeded'
  | 'invalid-url'
  | 'unsafe-address'
  | 'timeout'
  | 'too-many-redirects'
  | 'redirect-missing-location'
  | 'unsupported-content-type'
  | 'response-too-large'
  | 'network-error'
  | 'parse-error'
  | 'http-error'
  | 'empty-body'

export interface WebFetchDiagnostics {
  readonly status: WebFetchDiagnosticStatus
  readonly errorCode?: WebFetchDiagnosticStatus
  readonly statusCode?: number
  readonly contentType?: string
  readonly contentKind?: WebFetchContentKind
  readonly failureKind?: WebFetchFailureKind
  readonly retryable?: boolean
  readonly actionHint?: string
  readonly partial?: boolean
  readonly truncated?: boolean
  readonly truncationReason?: string
  readonly redirectCount: number
  readonly rawBytes: number
  readonly parseInputBytes: number
  readonly parsedBytes: number
  /**
   * `connect` is retained in the stable schema. The current fetch adapter
   * exposes connection establishment and TTFB as one response wait, so that
   * combined duration is recorded under `ttfb` until a lower-level transport
   * adapter can split it.
   */
  readonly timings: TimingBreakdown
}

export interface FetchedPage {
  readonly finalUrl: string
  readonly status: number
  readonly contentType?: string
  readonly contentLength?: number
  readonly body: string
  readonly html?: string
  readonly text?: string
  readonly links?: readonly FetchedLink[]
  readonly artifactRef?: string
  readonly contentFingerprint?: string
  readonly contentDigest?: string
  readonly contentKind?: WebFetchContentKind
  readonly partial?: boolean
  readonly truncated?: boolean
  readonly truncationReason?: string
  readonly structuredSummary?: StructuredContentSummary
  readonly title?: string
  readonly description?: string
  readonly ogTitle?: string
  readonly ogImage?: string
  readonly redirects: readonly string[]
  readonly redirectHops?: readonly WebFetchRedirectHop[]
  readonly responseMetadata?: WebFetchResponseMetadata
  readonly diagnostics?: WebFetchDiagnostics
}

export interface FetchedLink {
  readonly text: string
  readonly href: string
}

export type { PageQuality, PageQualityStatus } from './page-quality.js'
