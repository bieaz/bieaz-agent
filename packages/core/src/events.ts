import type { EventDispatcher } from '@crawler-agent/runtime/index.js'
import type { AgentErrorCode } from './llm.js'
import type { RunCancelReason } from './session/index.js'

export interface AgentEventMap {
  readonly [type: string]: unknown
  readonly 'agent.started': {
    readonly runId: string
    readonly sessionId: string
    readonly input: string
  }
  readonly 'agent.step': {
    readonly runId: string
    readonly sessionId: string
    readonly step: number
  }
  readonly 'agent.delta': {
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly delta: string
  }
  readonly 'agent.completed': {
    readonly runId: string
    readonly sessionId: string
    readonly steps: number
    readonly answer: string
  }
  readonly 'agent.failed': {
    readonly runId: string
    readonly sessionId: string
    readonly error: string
    readonly errorCode: AgentErrorCode
    readonly retryable: boolean
    readonly attempts: number
  }
  readonly 'agent.cancelled': {
    readonly runId: string
    readonly sessionId: string
    readonly steps: number
    readonly cancelReason: RunCancelReason
  }
  readonly 'provider.attempt.started': {
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly maxAttempts: number
  }
  readonly 'provider.attempt.completed': {
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly maxAttempts: number
    readonly durationMs: number
  }
  readonly 'provider.attempt.failed': {
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly maxAttempts: number
    readonly durationMs: number
    readonly errorCode: AgentErrorCode
    readonly retryable: boolean
    readonly httpStatus?: number
    readonly retryAfterMs?: number
  }
  readonly 'provider.retry.scheduled': {
    readonly runId: string
    readonly sessionId: string
    readonly step: number
    readonly attempt: number
    readonly nextAttempt: number
    readonly retryDelayMs: number
    readonly errorCode: AgentErrorCode
    readonly httpStatus?: number
  }
  readonly 'tool.called': {
    readonly runId: string
    readonly sessionId: string
    readonly callId: string
    readonly name: string
  }
  readonly 'tool.completed': {
    readonly runId: string
    readonly sessionId: string
    readonly callId: string
    readonly name: string
    readonly durationMs: number
  }
  readonly 'tool.failed': {
    readonly runId: string
    readonly sessionId: string
    readonly callId: string
    readonly name: string
    readonly durationMs: number
  }
  readonly 'tool.cancelled': {
    readonly runId: string
    readonly sessionId: string
    readonly callId: string
    readonly name: string
    readonly durationMs: number
    readonly cancelReason: RunCancelReason
  }
}

export type AgentEventDispatcher = EventDispatcher<AgentEventMap>
