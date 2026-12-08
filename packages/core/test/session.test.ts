import { describe, expect, it } from 'vitest'
import { createSession, restoreSession } from '../src/index.js'
import type { AssistantMessage, SessionRecord, SystemMessage } from '../src/index.js'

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
    session.appendRun({
      runId: 'run-1',
      sessionId: 'session-1',
      startedAt: '2026-12-07T00:00:00.000Z',
      completedAt: '2026-12-07T00:00:01.000Z',
      status: 'completed',
      steps: 2,
      answer: 'done',
    })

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
        run: expect.objectContaining({ status: 'completed', steps: 2 }),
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

  it('restores contiguous session records and continues sequence numbers', () => {
    const records: SessionRecord[] = [
      {
        seq: 1,
        at: '2026-12-07T01:02:03.000Z',
        kind: 'message',
        message: { role: 'system', content: 'Restored prompt.' },
      },
      {
        seq: 2,
        at: '2026-12-07T01:02:04.000Z',
        kind: 'message',
        message: { role: 'user', content: 'Restored question.' },
      },
      {
        seq: 3,
        at: '2026-12-07T01:02:05.000Z',
        kind: 'message',
        message: { role: 'assistant', content: 'Restored answer.' },
      },
    ]

    const session = restoreSession('restored', records)

    expect(session.id).toBe('restored')
    expect(session.messages()).toEqual([
      { role: 'system', content: 'Restored prompt.' },
      { role: 'user', content: 'Restored question.' },
      { role: 'assistant', content: 'Restored answer.' },
    ])
    expect(session.records()).toEqual(records)

    session.appendMessage({ role: 'user', content: 'Continue.' })

    expect(session.records().at(-1)).toEqual(
      expect.objectContaining({
        seq: 4,
        kind: 'message',
        message: { role: 'user', content: 'Continue.' },
      }),
    )
    expect(() =>
      restoreSession('duplicate', [
        { seq: 1, at: records[0]!.at, kind: 'message', message: records[0]!.message },
        { seq: 1, at: records[1]!.at, kind: 'message', message: records[1]!.message },
      ]),
    ).toThrow('session records must be contiguous')
    expect(() =>
      restoreSession('gap', [
        { seq: 1, at: records[0]!.at, kind: 'message', message: records[0]!.message },
        { seq: 3, at: records[2]!.at, kind: 'message', message: records[2]!.message },
      ]),
    ).toThrow('session records must be contiguous')
  })
})
