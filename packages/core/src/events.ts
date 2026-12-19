import type { EventDispatcher } from '@crawler-agent/runtime/index.js'
import type { AgentErrorCode } from './llm.js'
import type {
  ContextProjectionProfile,
  ProjectedArtifactReference,
  ProjectedSegmentReference,
} from './context/projector.js'
import type {
  ContextComposition,
  TimingBreakdown,
  UsageObservation,
} from './observability/index.js'
import type { RunCancelReason, RunCompletionReason, RunEvidenceSummary } from './session/index.js'
import type { ToolProfileBudget } from './context/tool-profile-budget.js'
import type {
  RunBudgetLimits,
  RunBudgetProfileName,
  RunBudgetResource,
  ToolResultObservation,
  ToolSkipReason,
} from './tools/types.js'

export interface ToolOutcomeEvent extends ToolResultObservation {
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly step: number
  readonly attemptId: string
  readonly callId: string
  readonly name: string
  readonly durationMs: number
}

export interface ProviderContextProjection {
  readonly profile: ContextProjectionProfile
  readonly beforeBytes: number
  readonly afterBytes: number
  readonly estimatedTokens: number
  readonly omittedMessages: number
  readonly omittedToolCalls: number
  readonly omittedSegments: number
  readonly artifacts: readonly ProjectedArtifactReference[]
  readonly segments: readonly ProjectedSegmentReference[]
}

export interface ToolSkippedEvent extends ToolOutcomeEvent {
  readonly reason: ToolSkipReason
  readonly budgetResource?: RunBudgetResource
  readonly budgetLimit?: number
  readonly budgetUsed?: number
}

export interface AgentEventMap {
  readonly [type: string]: unknown
  readonly 'agent.started': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly input: string
    readonly budget?: {
      readonly profile: RunBudgetProfileName
      readonly limits: RunBudgetLimits
      readonly toolProfile?: ToolProfileBudget
    }
  }
  readonly 'agent.step': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
  }
  readonly 'agent.delta': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attemptId: string
    readonly delta: string
  }
  readonly 'agent.completed': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly steps: number
    readonly answer: string
    readonly partial?: boolean
    readonly completionReason?: RunCompletionReason
    readonly evidence?: RunEvidenceSummary
  }
  readonly 'agent.failed': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly error: string
    readonly errorCode: AgentErrorCode
    readonly retryable: boolean
    readonly attempts: number
    readonly partial?: boolean
    readonly completionReason?: RunCompletionReason
    readonly evidence?: RunEvidenceSummary
  }
  readonly 'agent.cancelled': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly steps: number
    readonly cancelReason: RunCancelReason
  }
  readonly 'agent.max-steps-reached': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly steps: number
  }
  readonly 'provider.attempt.started': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly attemptId: string
    readonly maxAttempts: number
    readonly contextComposition: ContextComposition
    readonly contextProjection?: ProviderContextProjection
  }
  readonly 'provider.attempt.usage': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly attemptId: string
    readonly maxAttempts: number
    readonly usage: UsageObservation
  }
  readonly 'provider.attempt.completed': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly attemptId: string
    readonly maxAttempts: number
    readonly durationMs: number
    readonly usage: UsageObservation
    readonly timingBreakdown: TimingBreakdown
  }
  readonly 'provider.attempt.failed': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly attemptId: string
    readonly maxAttempts: number
    readonly durationMs: number
    readonly timingBreakdown: TimingBreakdown
    readonly errorCode: AgentErrorCode
    readonly retryable: boolean
    readonly httpStatus?: number
    readonly retryAfterMs?: number
  }
  readonly 'provider.retry.scheduled': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly attemptId: string
    readonly nextAttempt: number
    readonly retryDelayMs: number
    readonly errorCode: AgentErrorCode
    readonly httpStatus?: number
  }
  readonly 'tool.called': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attemptId: string
    readonly callId: string
    readonly name: string
  }
  readonly 'tool.completed': ToolOutcomeEvent
  readonly 'tool.failed': ToolOutcomeEvent
  readonly 'tool.skipped': ToolSkippedEvent
  readonly 'tool.cancelled': {
    readonly taskId?: string
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attemptId: string
    readonly callId: string
    readonly name: string
    readonly durationMs: number
    readonly cancelReason: RunCancelReason
  }
}

export type AgentEventDispatcher = EventDispatcher<AgentEventMap>
