import type { RecallObservation } from '@crawler-agent/core/index.js'
import type { SearchSourceQualityInput } from './source-ranking.js'

export interface WebSearchInput {
  readonly query: string
  readonly maxResults?: number
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly topic?: 'general' | 'news'
  readonly timeRange?: 'day' | 'week' | 'month' | 'year'
  readonly searchDepth?: 'basic' | 'advanced'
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
  readonly publishedAt?: string
  readonly updatedAt?: string
  readonly quality?: SearchSourceQualityInput
  readonly sourceIndependence?: number
  readonly sourceIndependenceGroup?: string
  readonly rankingScore?: number
  readonly rankingReasons?: readonly string[]
  readonly freshness?: number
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

export interface WebSearchResultEnvelopeArtifact {
  readonly status: 'created' | 'deduped' | 'unavailable' | 'failed'
  readonly ref?: string
  readonly bytes?: number
  readonly estimatedTokens?: number
  readonly message?: string
}

export interface WebSearchResultEnvelope {
  readonly artifact?: WebSearchResultEnvelopeArtifact
  readonly droppedSnippetBytes?: number
  readonly droppedResults?: number
}

export interface WebSearchDiagnostics {
  readonly backends: readonly WebSearchBackendDiagnostic[]
  readonly recall: RecallObservation
  readonly failures?: readonly string[]
  readonly fallback?: WebSearchFallbackReason
  readonly snippetTruncated?: boolean
  readonly resultsTruncated?: boolean
  readonly resultEnvelope?: WebSearchResultEnvelope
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

export interface WebSearchToolOptions {
  readonly maxSnippetBytes?: number
  readonly maxResultBytes?: number
}
