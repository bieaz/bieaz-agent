import type { AgentStatus, Message } from './types.js'
import type { ToolCall, ToolResult } from '../tools/index.js'

export interface SessionRecord {
  readonly seq: number
  readonly at: string
  readonly kind: 'message' | 'run'
  readonly message?: Message
  readonly run?: RunRecord
}

export interface RecordedToolCall {
  readonly call: ToolCall
  readonly result: ToolResult
  readonly durationMs: number
}

export interface RunEventRecord {
  readonly seq: number
  readonly at: string
  readonly runId: string
  readonly type: string
  readonly payload: unknown
}

export interface RunRecord {
  readonly runId: string
  readonly sessionId: string
  readonly startedAt: string
  readonly completedAt: string
  readonly status: AgentStatus
  readonly steps: number
  readonly error?: string
  readonly answer?: string
  readonly toolCalls?: readonly RecordedToolCall[]
  readonly events?: readonly RunEventRecord[]
}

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
      return history.flatMap((item) => (item.message ? [item.message] : []))
    },
    records() {
      return [...history]
    },
  }

  return session
}
