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
  readonly type: string
  readonly payload: unknown
}

export interface RunRecord {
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
  let seq = 0
  const history: SessionRecord[] = []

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
