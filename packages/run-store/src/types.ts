import type { AgentRunResult, RunEventRecord, Session } from '@crawler-agent/core/index.js'

export interface BeginRunInput {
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
}

export interface ReplayRunOptions {
  readonly onEvent?: (event: RunEventRecord) => void | Promise<void>
}

export interface JsonlRunStore {
  beginRun(input: BeginRunInput): Promise<RunWriter>
  loadRun(runId: string): Promise<StoredRun>
  replayRun(runId: string, options?: ReplayRunOptions): Promise<StoredRun>
}

export type RunStore = JsonlRunStore
