import type {
  AgentRunResult,
  ArtifactWriteResult,
  ContextComposition,
  RecallObservation,
  RunBudgetLimits,
  RunBudgetProfileName,
  RunBudgetResource,
  RunCompletionReason,
  RunFinalizationTrigger,
  RunEventRecord,
  Session,
  TimingBreakdown,
  ToolProfileBudget,
  TRACE_SCHEMA_VERSION,
  TraceSource,
  UsageObservation,
} from '@crawler-agent/core/index.js'

export interface BeginRunInput {
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly session: Session
}

export interface RunWriter {
  readonly runId: string
  readonly sessionId: string
  commit(result: AgentRunResult): Promise<void>
}

export interface StoredRun {
  readonly runId: string
  readonly sessionId: string
  readonly session: Session
  readonly events: readonly RunEventRecord[]
  readonly result: AgentRunResult
  readonly trace: RunTrace
}

export interface RunTraceStep {
  readonly step: number
  readonly providerAttemptIds: readonly string[]
  readonly toolCallIds: readonly string[]
  readonly sourceIds: readonly string[]
}

export interface RunTraceProviderAttempt {
  readonly step: number
  readonly attempt: number
  readonly attemptId: string
  readonly status: 'started' | 'completed' | 'failed'
  readonly maxAttempts?: number
  readonly usage: UsageObservation
  readonly contextComposition?: ContextComposition
  readonly timingBreakdown?: TimingBreakdown
  readonly errorCode?: string
  readonly retryable?: boolean
  readonly httpStatus?: number
  readonly retryAfterMs?: number
}

export interface RunTraceToolCall {
  readonly step: number
  readonly attemptId: string
  readonly callId: string
  readonly name: string
  readonly status: 'started' | 'completed' | 'failed' | 'cancelled' | 'skipped'
  readonly durationMs?: number
  readonly rawResultBytes?: number
  readonly providerContextBytes?: number
  readonly estimatedTokens?: number
  readonly truncated?: boolean
  readonly terminationReason?: string
  readonly skipReason?: string
  readonly artifactRefs: readonly string[]
  readonly contentDigest?: string
  readonly contentSummary?: string
  readonly duplicate?: 'exact' | 'near'
  readonly duplicateOf?: string
  readonly duplicateSimilarity?: number
  readonly sourceIds: readonly string[]
  readonly diagnostics?: unknown
}

export interface RunTraceBudget {
  readonly profile: RunBudgetProfileName
  readonly limits: RunBudgetLimits
  readonly toolProfile?: ToolProfileBudget
}

export interface RunTraceSource {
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
  readonly tool: string
  readonly step: number
  readonly callId: string
}

export interface RunTraceSize {
  readonly traceBytes: number
  readonly artifactBytes: number
  readonly artifactByteRatio: number
}

export interface RunTrace {
  readonly schemaVersion: typeof TRACE_SCHEMA_VERSION
  readonly source: TraceSource
  readonly authoritativeSources: readonly ['session.jsonl', 'events.jsonl', 'result.json']
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly status: AgentRunResult['status']
  readonly completionReason?: RunCompletionReason
  readonly partial?: boolean
  readonly budgetResource?: RunBudgetResource
  readonly finalizationTrigger?: RunFinalizationTrigger
  readonly budget?: RunTraceBudget
  readonly startedAt: string
  readonly completedAt: string
  readonly events: readonly RunEventRecord[]
  readonly sessionRecordCount: number
  readonly usage: UsageObservation
  readonly steps: readonly RunTraceStep[]
  readonly providerAttempts: readonly RunTraceProviderAttempt[]
  readonly toolCalls: readonly RunTraceToolCall[]
  readonly sources: readonly RunTraceSource[]
  readonly recall: readonly RecallObservation[]
  readonly timingBreakdown: TimingBreakdown
  readonly size: RunTraceSize
}

export interface ReplayRunOptions {
  readonly onEvent?: (event: RunEventRecord) => void | Promise<void>
}

export interface ArtifactCleanupResult {
  readonly scanned: number
  readonly removed: readonly string[]
  readonly retained: readonly string[]
}

export interface JsonlRunStore {
  beginRun(input: BeginRunInput): Promise<RunWriter>
  loadRun(runId: string): Promise<StoredRun>
  loadTrace(runId: string): Promise<RunTrace>
  replayRun(runId: string, options?: ReplayRunOptions): Promise<StoredRun>
  put(content: string): Promise<ArtifactWriteResult>
  get(ref: string): Promise<string>
  cleanupOrphanedArtifacts(): Promise<ArtifactCleanupResult>
}

export type RunStore = JsonlRunStore
