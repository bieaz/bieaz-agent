import type { FetchedPage, WebFetchInput } from '@crawler-agent/tools-webfetch/index.js'

export interface CrawlTask {
  readonly goal: string
  readonly seedUrls: readonly string[]
  readonly policy?: Partial<CrawlerPolicy>
}

export type CrawlScope =
  | { readonly type: 'origin' }
  | { readonly type: 'host' }
  | { readonly type: 'allowlist'; readonly hosts: readonly string[] }

export interface CrawlerPolicy {
  readonly scope: CrawlScope
  readonly maxPages: number
  readonly maxDepth: number
  readonly minIntervalMs: number
  readonly maxRetries: number
  readonly requestTimeoutMs: number
  readonly maxDurationMs: number
  readonly maxContentCharsPerPage: number
  readonly maxRedirects?: number
}

export interface CrawlPageResult {
  readonly requestedUrl: string
  readonly finalUrl?: string
  readonly depth: number
  readonly status: 'succeeded' | 'failed'
  readonly httpStatus?: number
  readonly title?: string
  readonly excerpt?: string
  readonly discoveredLinks: number
  readonly attempts: number
  readonly error?: string
}

export type CrawlStopReason =
  'queue-empty' | 'max-pages' | 'max-duration' | 'max-redirects' | 'invalid-task'

export interface CrawlReport {
  readonly goal: string
  readonly status: 'completed' | 'partial' | 'failed'
  readonly stopReason: CrawlStopReason
  readonly pagesAttempted: number
  readonly pagesSucceeded: number
  readonly pagesFailed: number
  readonly linksDiscovered: number
  readonly linksQueued: number
  readonly linksSkippedDuplicate: number
  readonly linksSkippedOutOfScope: number
  readonly linksSkippedMaxDepth: number
  readonly redirectsFollowed?: number
  readonly durationMs: number
  readonly pages: readonly CrawlPageResult[]
}

export interface CrawlerAgent {
  run(task: CrawlTask): Promise<CrawlReport>
}

export interface CrawlPageFetcher {
  fetchPage(input: WebFetchInput): Promise<FetchedPage>
}

export interface CrawlerAgentOptions {
  readonly client: CrawlPageFetcher
  readonly policy?: Partial<CrawlerPolicy>
}
