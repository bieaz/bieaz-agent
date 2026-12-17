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
  'timeout' | 'invalid-input' | 'not-found' | 'execution-error' | 'artifact-error'

export type ToolTerminationReason =
  'completed' | 'error' | 'timeout' | 'cancelled' | 'truncated' | 'size-limit' | 'time-limit'

export type ToolDuplicateKind = 'exact' | 'near'

export interface ToolResultSource {
  readonly sourceId: string
  readonly title?: string
  readonly url?: string
  readonly finalUrl?: string
  readonly domain?: string
  readonly publishedAt?: string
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
}

export interface ToolExecutionContext {
  readonly signal: AbortSignal
  readonly timeoutMs: number
  readonly artifactStore?: ToolArtifactStore
}

export interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: ToolSchema
  execute(
    input: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<ToolResult> | ToolResult
}
