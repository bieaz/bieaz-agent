import { access, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createAgentLoop,
  createToolExecutor,
  createToolRegistry,
} from '@crawler-agent/core/index.js'
import type {
  AgentEventMap,
  AgentRunResult,
  Provider,
  ToolDefinition,
} from '@crawler-agent/core/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import { createJsonlRunStore } from '../src/index.js'

const runId = '00000000-0000-4000-8000-000000000001'
const sessionId = '00000000-0000-4000-8000-000000000002'
const temporaryDirectories: string[] = []

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the input.',
  parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
  execute(input) {
    return { content: `echo:${String(input.value)}` }
  },
}

function scriptedProvider(): Provider {
  let step = 0
  return {
    async request() {
      step++
      if (step === 1) {
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'persisted' } }],
        }
      }
      return { type: 'final', content: 'persisted answer' }
    },
  }
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-run-store-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('jsonl run store', () => {
  it('writes session, events, and result files and loads an equivalent run', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const registry = createToolRegistry()
    registry.register(echoTool)
    const loop = createAgentLoop({
      provider: scriptedProvider(),
      registry,
      executor: createToolExecutor(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const writer = await store.beginRun({ runId, sessionId })

    const result = await loop.run(writer.session, 'persist this run', { runId })
    await writer.commit(result)

    const runDirectory = join(rootDir, runId)
    expect((await readdir(runDirectory)).sort()).toEqual([
      'events.jsonl',
      'result.json',
      'session.jsonl',
    ])
    await Promise.all([
      access(join(runDirectory, 'session.jsonl')),
      access(join(runDirectory, 'events.jsonl')),
      access(join(runDirectory, 'result.json')),
    ])

    const loaded = await store.loadRun(runId)
    expect(loaded.runId).toBe(runId)
    expect(loaded.sessionId).toBe(sessionId)
    expect(loaded.session.messages()).toEqual(writer.session.messages())
    expect(loaded.session.records()).toEqual(writer.session.records())
    expect(loaded.events).toEqual(result.events)
    expect(loaded.result).toEqual(result)
    expect(loaded.result.status).toBe('completed')
    expect(loaded.result.answer).toBe('persisted answer')
    expect(loaded.result.toolCalls).toEqual(result.toolCalls)

    const previousSequence = loaded.session.records().at(-1)?.seq ?? 0
    loaded.session.appendMessage({ role: 'user', content: 'continue from restored session' })
    expect(loaded.session.records().at(-1)).toEqual(
      expect.objectContaining({
        seq: previousSequence + 1,
        message: { role: 'user', content: 'continue from restored session' },
      }),
    )
  })
})
