import { describe, expect, it } from 'vitest'
import { createSession } from '../src/index.js'
import type { AssistantMessage, SystemMessage } from '../src/index.js'

describe('session', () => {
  it('keeps messages and run records in append order', () => {
    const session = createSession('session-1')
    const system: SystemMessage = { role: 'system', content: 'You are a crawler agent.' }
    const assistant: AssistantMessage = {
      role: 'assistant',
      content: 'I will search.',
      toolCalls: [{ id: 'call-1', name: 'websearch', arguments: { query: 'node' } }],
    }

    session.appendMessage(system)
    session.appendMessage({ role: 'user', content: 'Find Node.js docs.' })
    session.appendMessage(assistant)
    session.appendMessage({
      role: 'tool',
      toolCallId: 'call-1',
      name: 'websearch',
      content: 'result',
      isError: false,
    })
    session.appendRun({ status: 'completed', steps: 2 })

    expect(session.id).toBe('session-1')
    expect(session.messages()).toEqual([
      system,
      { role: 'user', content: 'Find Node.js docs.' },
      assistant,
      {
        role: 'tool',
        toolCallId: 'call-1',
        name: 'websearch',
        content: 'result',
        isError: false,
      },
    ])
    expect(session.records()).toEqual([
      expect.objectContaining({ seq: 1, kind: 'message', message: system }),
      expect.objectContaining({
        seq: 2,
        kind: 'message',
        message: { role: 'user', content: 'Find Node.js docs.' },
      }),
      expect.objectContaining({ seq: 3, kind: 'message', message: assistant }),
      expect.objectContaining({ seq: 4, kind: 'message' }),
      expect.objectContaining({
        seq: 5,
        kind: 'run',
        run: { status: 'completed', steps: 2 },
      }),
    ])
    expect(new Set(session.records().map((record) => record.seq))).toEqual(new Set([1, 2, 3, 4, 5]))
  })

  it('returns stable snapshots instead of internal history', () => {
    const session = createSession('session-2')
    session.appendMessage({ role: 'user', content: 'first' })
    const messages = session.messages()
    const records = session.records()

    session.appendMessage({ role: 'user', content: 'second' })

    expect(messages).toHaveLength(1)
    expect(records).toHaveLength(1)
    expect(session.messages()).toHaveLength(2)
    expect(session.records()).toHaveLength(2)
  })
})
