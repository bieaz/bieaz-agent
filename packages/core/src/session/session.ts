import type { AgentErrorCode, LlmUsage } from '../llm.js'
import type { Message } from './types.js'
import type { RunBudgetResource, ToolCall, ToolResult, ToolResultSource } from '../tools/index.js'

export type SessionRecord =
  | {
      readonly seq: number
      readonly at: string
      readonly kind: 'message'
      readonly message: Message
    }
  | {
      readonly seq: number
      readonly at: string
      readonly kind: 'run'
      readonly run: RunRecord
    }

export interface RecordedToolCall {
  readonly call: ToolCall
  readonly result: ToolResult
  readonly durationMs: number
}

export interface RunEventRecord {
  readonly seq: number
  readonly at: string
  readonly taskId?: string
  readonly runId: string
  readonly type: string
  readonly payload: unknown
}

export type RunCancelReason = 'user' | 'timeout' | 'shutdown' | 'unknown'

export type RunCompletionReason =
  | 'completed'
  | 'budget-exhausted'
  | 'max-steps-reached'
  | 'tool-failure-limit'
  | 'cancelled'
  | 'failed'

export type RunFinalizationTrigger =
  'soft-budget' | 'budget-exhausted' | 'max-steps-reached' | 'tool-failure-limit'

export type ProviderFailureMetadata =
  | {
      readonly errorCode?: never
      readonly retryable?: never
      readonly attempts?: never
    }
  | {
      readonly errorCode: AgentErrorCode
      readonly retryable: boolean
      readonly attempts: number
    }

export interface RunUsage extends LlmUsage {
  readonly estimatedCostUsd?: number
}

export interface RunMetrics {
  readonly durationMs: number
  readonly providerDurationMs: number
  readonly providerAttempts: number
  readonly providerRetries: number
  readonly toolCalls: number
  readonly toolDurationMs: number
}

export interface RunOmittedEvidence {
  readonly toolCalls: number
  readonly segments: number
  readonly bytes: number
}

export interface RunEvidenceSummary {
  readonly sources: readonly ToolResultSource[]
  readonly omitted: RunOmittedEvidence
  readonly uncertainty?: string
}

interface RunRecordBase {
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly startedAt: string
  readonly completedAt: string
  readonly steps: number
  readonly completionReason?: RunCompletionReason
  readonly partial?: boolean
  readonly budgetResource?: RunBudgetResource
  readonly finalizationTrigger?: RunFinalizationTrigger
  readonly evidence?: RunEvidenceSummary
  readonly toolCalls?: readonly RecordedToolCall[]
  readonly events?: readonly RunEventRecord[]
  readonly usage?: RunUsage
  readonly metrics?: RunMetrics
}

export type RunRecord =
  | (RunRecordBase & {
      readonly status: 'completed'
      readonly answer: string
      readonly error?: never
    })
  | (RunRecordBase & {
      readonly status: 'failed'
      readonly error: string
      readonly answer?: never
    } & ProviderFailureMetadata)
  | (RunRecordBase & {
      readonly status: 'max-steps-reached'
      readonly answer?: never
      readonly error?: never
    })
  | (RunRecordBase & {
      readonly status: 'cancelled'
      readonly cancelReason: RunCancelReason
      readonly answer?: never
      readonly error?: never
    })

export interface Session {
  readonly id: string
  appendMessage(message: Message): void
  appendRun(record: RunRecord): void
  messages(): readonly Message[]
  records(): readonly SessionRecord[]
}

export function createSession(id: string): Session {
  return createSessionFromHistory(id, [])
}

export function restoreSession(id: string, records: readonly SessionRecord[]): Session {
  if (records.some((record, index) => record.seq !== index + 1)) {
    throw new Error('session records must be contiguous')
  }
  return createSessionFromHistory(id, records)
}

function createSessionFromHistory(id: string, initialHistory: readonly SessionRecord[]): Session {
  let seq = initialHistory.at(-1)?.seq ?? 0
  const history = [...initialHistory]

  const session: Session = {
    id,
    appendMessage(message) {
      history.push({ seq: ++seq, at: new Date().toISOString(), kind: 'message', message })
    },
    appendRun(record) {
      history.push({ seq: ++seq, at: new Date().toISOString(), kind: 'run', run: record })
    },
    messages() {
      return history.flatMap((item) => (item.kind === 'message' ? [item.message] : []))
    },
    records() {
      return [...history]
    },
  }

  return session
}
