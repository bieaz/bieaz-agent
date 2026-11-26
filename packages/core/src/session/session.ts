import type { AgentStatus, Message } from './types.js'

export interface SessionRecord {
  readonly seq: number
  readonly at: string
  readonly kind: 'message' | 'run'
  readonly message?: Message
  readonly run?: RunRecord
}

export interface RunRecord {
  readonly status: AgentStatus
  readonly steps: number
  readonly error?: string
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
