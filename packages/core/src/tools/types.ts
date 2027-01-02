export interface ToolSchema {
  readonly type: 'object'
  readonly properties?: Readonly<Record<string, ToolPropertySchema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

export type ToolPropertySchema =
  | {
      readonly type: 'string'
      readonly minLength?: number
      readonly maxLength?: number
      readonly enum?: readonly string[]
      readonly description?: string
    }
  | {
      readonly type: 'number' | 'integer'
      readonly minimum?: number
      readonly maximum?: number
      readonly description?: string
    }
  | {
      readonly type: 'boolean'
      readonly description?: string
    }
  | {
      readonly type: 'array'
      readonly items: ToolPropertySchema
      readonly description?: string
    }
  | {
      readonly type: 'object'
      readonly properties?: Readonly<Record<string, ToolPropertySchema>>
      readonly required?: readonly string[]
      readonly additionalProperties?: boolean
      readonly description?: string
    }

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export type ToolErrorCode =
  | 'timeout'
  | 'invalid-input'
  | 'not-found'
  | 'execution-error'
  | 'artifact-error'
  | 'budget-exhausted'
  | 'resource-limit'

export type ToolTerminationReason =
  | 'completed'
  | 'error'
  | 'timeout'
  | 'cancelled'
  | 'truncated'
  | 'size-limit'
  | 'time-limit'
  | 'budget-exhausted'

export type ToolDuplicateKind = 'exact' | 'near'

export type ToolSkipReason = 'duplicate' | 'near-duplicate' | 'budget-exhausted'

export type RunBudgetProfileName = 'balanced' | 'high-recall'

export interface RunBudgetLimits {
  readonly maxSearches: number
  readonly maxFetches: number
  readonly maxRedirects: number
  readonly maxContextBytes: number
  readonly maxContextTokens: number
  readonly maxRetrievalRounds: number
  readonly maxWallTimeMs: number
  readonly maxParallelReadOnlyCalls: number
}

export interface RunBudgetOverride {
  readonly maxSearches?: number
  readonly maxFetches?: number
  readonly maxRedirects?: number
  readonly maxContextBytes?: number
  readonly maxContextTokens?: number
  readonly maxRetrievalRounds?: number
  readonly maxWallTimeMs?: number
  readonly maxParallelReadOnlyCalls?: number
}

export type RunBudgetProfile = RunBudgetOverride & {
  readonly name?: RunBudgetProfileName
  readonly profile?: RunBudgetProfileName
}

export type RunBudgetProfileInput = RunBudgetProfileName | RunBudgetProfile

export interface ResolvedRunBudget {
  readonly profile: RunBudgetProfileName
  readonly limits: RunBudgetLimits
}

export type RunBudgetResource =
  | 'maxSearches'
  | 'maxFetches'
  | 'maxRedirects'
  | 'maxContextBytes'
  | 'maxContextTokens'
  | 'maxRetrievalRounds'
  | 'maxWallTimeMs'

export interface ToolBudgetExhausted {
  readonly status: 'budget-exhausted'
  readonly resource: RunBudgetResource
  readonly limit: number
  readonly used: number
}

export interface ExtractAttemptLimits {
  readonly maxCalls: number
  readonly maxCallsPerSnapshot: number
}

export type ExtractAttemptClaim =
  | { readonly status: 'allowed' }
  | {
      readonly status: 'budget-exhausted'
      readonly scope: 'run' | 'snapshot'
      readonly limit: number
      readonly used: number
    }

export type ToolRunClaim =
  | { readonly status: 'allowed' }
  | {
      readonly status: 'duplicate'
      readonly kind: ToolDuplicateKind
      readonly duplicateOf: string
      readonly similarity: number
      readonly recovery?: FetchRecoveryReference
    }
  | ToolBudgetExhausted

export interface FetchRecoveryReference {
  readonly snapshotId?: string
  readonly finalUrl?: string
}

export interface ToolRunUsage {
  readonly searches: number
  readonly fetches: number
  readonly redirects: number
  readonly contextBytes: number
  readonly contextTokens: number
  readonly retrievalRounds: number
  readonly elapsedMs: number
}

export interface ToolRunState {
  readonly budget: ResolvedRunBudget
  readonly usage: ToolRunUsage
  claimSearch(query: string): ToolRunClaim
  claimFetch(url: string): ToolRunClaim
  releaseFetchClaim(url: string): boolean
  recordFetchSnapshot(url: string, recovery: FetchRecoveryReference): void
  claimExtract(queryKey: string): ToolRunClaim
  claimExtractAttempt(snapshotId: string, limits: ExtractAttemptLimits): ExtractAttemptClaim
  recordRedirects(count: number): ToolRunClaim
  checkBudget(resource: RunBudgetResource): ToolRunClaim
  consumeContext(bytes: number, tokens: number): ToolRunClaim
  replaceContextUsage(bytes: number, tokens: number): ToolRunClaim
  remainingRedirects(): number
  remainingContext(): { readonly bytes: number; readonly tokens: number }
  remainingFetches(): number
  remainingSummary(): {
    readonly searches: number
    readonly fetches: number
    readonly wallTimeMs: number
    readonly contextBytes: number
    readonly contextTokens: number
  }
  remainingWallTimeMs(): number
  recordRetrievalRound(): ToolRunClaim
  snapshot(): ToolRunUsage
  dispose(): void
}

export interface ToolResultSource {
  readonly sourceId: string
  readonly title?: string
  readonly url?: string
  readonly finalUrl?: string
  readonly canonicalUrl?: string
  readonly redirectChain?: readonly string[]
  readonly contentDigest?: string
  readonly domain?: string
  readonly publishedAt?: string
  readonly updatedAt?: string
  readonly snippet?: string
  readonly provider?: string
  readonly score?: number
  readonly rank?: number
}

export interface ToolResultDuplicateMatch {
  readonly kind: ToolDuplicateKind
  readonly duplicateOf: string
  readonly similarity: number
}

export interface ToolResultDeduplicator {
  classify(content: string, digest: string): ToolResultDuplicateMatch | undefined
  remember(content: string, digest: string): void
}

export interface ToolResultBudget {
  readonly maxBytes?: number
  readonly maxEstimatedTokens?: number
  readonly maxTimeMs?: number
}

export interface ToolResultBudgetUsage {
  readonly bytes: number
  readonly estimatedTokens: number
  readonly elapsedMs: number
}

export interface ToolResultBudgetTracker {
  readonly usage: ToolResultBudgetUsage
  consume(usage: Partial<ToolResultBudgetUsage>): void
  remaining(): ToolResultBudget
}

export interface ToolResultMessageMetadata {
  readonly errorCode?: ToolErrorCode
  readonly rawResultBytes?: number
  readonly providerContextBytes?: number
  readonly estimatedTokens?: number
  readonly truncated?: boolean
  readonly terminationReason?: ToolTerminationReason
  readonly artifactRefs?: readonly string[]
  readonly segmentRefs?: readonly string[]
  readonly contentDigest?: string
  readonly contentSummary?: string
  readonly duplicate?: ToolDuplicateKind
  readonly duplicateOf?: string
  readonly duplicateSimilarity?: number
}

export interface ToolResult extends ToolResultMessageMetadata {
  readonly content: string
  readonly isError?: boolean
  readonly sources?: readonly ToolResultSource[]
  readonly diagnostics?: unknown
}

export interface ToolResultObservation extends ToolResultMessageMetadata {
  readonly rawResultBytes: number
  readonly providerContextBytes: number
  readonly truncated: boolean
  readonly terminationReason: ToolTerminationReason
  readonly artifactRefs: readonly string[]
  readonly diagnostics?: unknown
}

export interface ArtifactWriteResult {
  readonly ref: string
  readonly bytes: number
  readonly estimatedTokens: number
  readonly status: 'created' | 'deduped'
  readonly dedupeReason: 'new-content' | 'same-content-hash'
}

export interface ToolArtifactStore {
  put(content: string): Promise<ArtifactWriteResult>
  get(ref: string): Promise<string>
}

export interface ToolResultBudgetTrackerOptions extends ToolResultBudget {}

export interface CreateToolResultOptions extends ToolResultBudget {
  readonly maxSummaryBytes?: number
  readonly elapsedMs?: number
  readonly deduplicator?: ToolResultDeduplicator
}

export interface ProcessToolResultOptions extends CreateToolResultOptions {
  readonly artifactStore?: ToolArtifactStore
}

export interface ToolExecutionOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly resultBudget?: ToolResultBudget
  readonly artifactStore?: ToolArtifactStore
  readonly deduplicator?: ToolResultDeduplicator
  readonly runState?: ToolRunState
}

export interface ToolExecutionContext {
  readonly signal: AbortSignal
  readonly timeoutMs: number
  readonly artifactStore?: ToolArtifactStore
  readonly runState?: ToolRunState
}

export interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: ToolSchema
  readonly readOnly?: boolean
  readonly parallelSafe?: boolean
  execute(
    input: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<ToolResult> | ToolResult
}
