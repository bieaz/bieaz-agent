import type { RecallObservation } from '@crawler-agent/core/index.js'
import type { SearchSourceQualityInput } from './source-ranking.js'

export interface WebSearchInput {
  readonly query: string
  readonly maxResults?: number
}

export interface WebSearchResultItem {
  readonly title: string
  readonly url: string
  readonly snippet?: string
  readonly provider?: string
  readonly score?: number
  readonly rank?: number
  readonly sourceId?: string
  readonly finalUrl?: string
  readonly canonicalUrl?: string
  readonly redirectChain?: readonly string[]
  readonly contentDigest?: string
  readonly domain?: string
  readonly quality?: SearchSourceQualityInput
  readonly sourceIndependence?: number
  readonly sourceIndependenceGroup?: string
  readonly rankingScore?: number
  readonly rankingReasons?: readonly string[]
}

export type WebSearchBackendStatus = 'succeeded' | 'empty' | 'timeout' | 'failed' | 'skipped'

export interface WebSearchBackendHealthOptions {
  readonly maxFanout?: number
  readonly slowThresholdMs?: number
}

export interface WebSearchBackendDiagnostic {
  readonly backendAttemptId: string
  readonly name: string
  readonly status: WebSearchBackendStatus
  readonly durationMs: number
  readonly resultCount: number
  readonly sourceIds: readonly string[]
  readonly errorCode?: string
  readonly fallbackReason?: string
  readonly health?: 'healthy' | 'degraded' | 'unknown'
}

export type WebSearchFallbackReason = 'partial-results' | 'empty-results' | 'all-backends-failed'

export interface WebSearchDiagnostics {
  readonly backends: readonly WebSearchBackendDiagnostic[]
  readonly recall: RecallObservation
  readonly fallback?: WebSearchFallbackReason
}

export interface WebSearchOutput {
  readonly provider: string
  readonly query: string
  readonly results: WebSearchResultItem[]
  readonly failures?: readonly string[]
  readonly diagnostics?: WebSearchDiagnostics
}

export interface WebSearchClient {
  search(input: WebSearchInput): Promise<WebSearchOutput>
}
