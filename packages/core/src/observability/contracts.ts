import type { LlmUsage } from '../llm.js'

export const TRACE_SCHEMA_VERSION = 1 as const

export type TraceSource = 'session-events-result'

export interface TraceHeaderInput {
  readonly runId: string
  readonly sessionId: string
}

export interface TraceHeader {
  readonly schemaVersion: typeof TRACE_SCHEMA_VERSION
  readonly source: TraceSource
  readonly runId: string
  readonly sessionId: string
}

export interface TraceLinkInput {
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly step?: number
  readonly attemptId?: string
  readonly callId?: string
  readonly sourceId?: string
}

export interface TraceLink {
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly step?: number
  readonly attemptId?: string
  readonly callId?: string
  readonly sourceId?: string
}

export type UsageObservation =
  | {
      readonly status: 'reported'
      readonly usage: LlmUsage
    }
  | {
      readonly status: 'not-reported'
      readonly reason: 'provider-omitted'
    }

export function classifyUsage(usage: LlmUsage | undefined): UsageObservation {
  if (usage === undefined) {
    return { status: 'not-reported', reason: 'provider-omitted' }
  }

  const reported: {
    inputTokens?: number
    outputTokens?: number
    totalTokens?: number
  } = {}

  if (usage.inputTokens !== undefined) {
    reported.inputTokens = usage.inputTokens
  }
  if (usage.outputTokens !== undefined) {
    reported.outputTokens = usage.outputTokens
  }
  if (usage.totalTokens !== undefined) {
    reported.totalTokens = usage.totalTokens
  }

  return { status: 'reported', usage: reported }
}

export function createTraceHeader(input: TraceHeaderInput): TraceHeader {
  return {
    schemaVersion: TRACE_SCHEMA_VERSION,
    source: 'session-events-result',
    runId: input.runId,
    sessionId: input.sessionId,
  }
}

export function createTraceLink(input: TraceLinkInput): TraceLink {
  const link: {
    taskId?: string
    runId: string
    sessionId: string
    step?: number
    attemptId?: string
    callId?: string
    sourceId?: string
  } = {
    runId: input.runId,
    sessionId: input.sessionId,
  }

  if (input.taskId !== undefined) {
    link.taskId = input.taskId
  }
  if (input.step !== undefined) {
    link.step = input.step
  }
  if (input.attemptId !== undefined) {
    link.attemptId = input.attemptId
  }
  if (input.callId !== undefined) {
    link.callId = input.callId
  }
  if (input.sourceId !== undefined) {
    link.sourceId = input.sourceId
  }

  return link
}
