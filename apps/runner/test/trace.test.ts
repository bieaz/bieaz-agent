import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentRunResult } from '@crawler-agent/core/index.js'
import { buildRunnerTraceRecords, writeRunnerTrace } from '../src/trace.js'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

function completedResult(): AgentRunResult {
  const now = Date.now()
  const startedAt = new Date(now).toISOString()
  const completedAt = new Date(now + 100).toISOString()
  return {
    runId: 'run-1',
    sessionId: 'session-1',
    startedAt,
    completedAt,
    status: 'completed',
    steps: 2,
    answer: 'final answer',
    metrics: {
      durationMs: 100,
      providerDurationMs: 40,
      providerAttempts: 2,
      providerRetries: 0,
      toolCalls: 1,
      toolDurationMs: 20,
    },
    toolCalls: [
      {
        call: {
          id: 'call-1',
          name: 'websearch',
          arguments: { query: 'temporary-secret https://example.org/a?token=abc' },
        },
        result: { content: 'result https://example.org/file.png?X-Amz-Signature=abc' },
        durationMs: 20,
      },
    ],
    events: [
      {
        seq: 1,
        at: startedAt,
        runId: 'run-1',
        type: 'agent.started',
        payload: {},
      },
    ],
  } as AgentRunResult
}

describe('Runner trace', () => {
  it('builds contiguous message and tool records with Unix millisecond timestamps', () => {
    const records = buildRunnerTraceRecords({
      prompt: '  question with\nnewline  ',
      systemPrompt: 'system prompt',
      result: completedResult(),
      secret: 'temporary-secret',
    })

    expect(records.map((record) => record.seq)).toEqual([0, 1, 2, 3, 4])
    expect(records[0]).toMatchObject({ role: 'system', turn: 0 })
    expect(records[1]).toMatchObject({ role: 'user', content: '  question with\nnewline  ' })
    expect(records[2]).toMatchObject({ role: 'assistant', content: '' })
    expect(records[3]).toMatchObject({
      role: 'tool',
      name: 'websearch',
      arguments: { query: '[REDACTED] https://example.org/a?[REDACTED]' },
      result: 'result https://example.org/file.png?[REDACTED]',
    })
    expect(records[4]).toMatchObject({ role: 'assistant', content: 'final answer' })
    for (const record of records) {
      expect(Number.isInteger(record.time)).toBe(true)
      expect(record.time).toBeGreaterThan(0)
    }
  })

  it('writes one valid JSON object per line at an absolute path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'crawler-runner-trace-'))
    directories.push(directory)

    const path = await writeRunnerTrace(directory, {
      prompt: 'question',
      systemPrompt: 'system prompt',
      result: completedResult(),
      secret: 'temporary-secret',
    })
    const text = await readFile(path, 'utf8')
    const lines = text.trimEnd().split('\n')

    expect(path).toBe(join(directory, 'trace-run-1.jsonl'))
    expect(lines).toHaveLength(5)
    for (const line of lines) {
      const record = JSON.parse(line) as { role?: string; seq?: number }
      expect(record.role).toBeTypeOf('string')
      expect(Number.isInteger(record.seq)).toBe(true)
    }
    expect(text).not.toContain('temporary-secret')
    expect(text).not.toContain('X-Amz-Signature')
  })
})
