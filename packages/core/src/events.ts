import type { EventDispatcher } from '@crawler-agent/runtime/index.js'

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
  }
  readonly 'tool.called': {
    readonly runId: string
    readonly sessionId: string
    readonly name: string
  }
  readonly 'tool.completed': {
    readonly runId: string
    readonly sessionId: string
    readonly name: string
    readonly durationMs: number
  }
  readonly 'tool.failed': {
    readonly runId: string
    readonly sessionId: string
    readonly name: string
    readonly durationMs: number
  }
}

export type AgentEventDispatcher = EventDispatcher<AgentEventMap>
