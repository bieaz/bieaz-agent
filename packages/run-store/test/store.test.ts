import { access, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
  ProviderRequestError,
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
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(sessionId)
    const writer = await store.beginRun({ runId, sessionId, session })

    const result = await loop.run(session, 'persist this run', { runId })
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
    expect(loaded.session.messages()).toEqual(session.messages())
    expect(loaded.session.records()).toEqual(session.records())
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

  it.each([
    [
      'failed',
      {
        async request() {
          throw new Error('persisted provider failure')
        },
      } satisfies Provider,
      undefined,
    ],
    [
      'max-steps-reached',
      {
        async request() {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'missing', arguments: {} }],
          } as const
        },
      } satisfies Provider,
      1,
    ],
  ])('persists %s results without a fabricated answer', async (status, provider, maxSteps) => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-${status}`, sessionId: `${sessionId}-${status}` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'produce a terminal result', {
      runId: ids.runId,
      ...(maxSteps === undefined ? {} : { maxSteps }),
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(loaded.result.status).toBe(status)
    expect(loaded.result).not.toHaveProperty('answer')
    expect(loaded.result).toEqual(result)
  })

  it('persists structured provider failure metadata', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-provider-failure`, sessionId: `${sessionId}-provider-failure` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider: {
        async request() {
          throw new ProviderRequestError('provider unavailable', {
            code: 'server-error',
            retryable: true,
            httpStatus: 503,
          })
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'persist a provider failure', {
      runId: ids.runId,
      providerRetry: {
        maxAttempts: 2,
        baseDelayMs: 0,
        maxDelayMs: 0,
        totalBudgetMs: 1_000,
        jitter: 'none',
      },
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'server-error',
        retryable: true,
        attempts: 2,
      }),
    )
    expect(loaded.result).toEqual(result)
    expect(loaded.events.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.failed',
      'provider.retry.scheduled',
      'provider.attempt.started',
      'provider.attempt.failed',
      'agent.failed',
    ])
  })

  it('persists usage, estimated cost, and run metrics', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-usage`, sessionId: `${sessionId}-usage` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider: {
        async request() {
          return {
            type: 'final',
            content: 'usage answer',
            usage: { inputTokens: 8, outputTokens: 5, totalTokens: 13 },
          }
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'record usage', {
      runId: ids.runId,
      costEstimator: () => 0.0042,
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result.usage).toEqual({
      inputTokens: 8,
      outputTokens: 5,
      totalTokens: 13,
      estimatedCostUsd: 0.0042,
    })
    expect(result.metrics).toEqual(
      expect.objectContaining({
        providerAttempts: 1,
        providerRetries: 0,
        toolCalls: 0,
      }),
    )
    expect(loaded.result).toEqual(result)
  })

  it('persists a cancelled run with its reason and without a fabricated result', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-cancelled`, sessionId: `${sessionId}-cancelled` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider: {
        async request() {
          throw new Error('cancelled provider must not be called')
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const controller = new AbortController()
    controller.abort('user')
    expect(controller.signal.aborted).toBe(true)

    const result = await loop.run(session, 'cancel this persisted run', {
      runId: ids.runId,
      signal: controller.signal,
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        toolCalls: [],
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
    expect(loaded.result).toEqual(result)
    expect(loaded.events.map((event) => event.type)).toEqual(['agent.started', 'agent.cancelled'])
  })

  it('persists and loads a structured tool timeout result', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-tool-timeout`, sessionId: `${sessionId}-tool-timeout` }
    const tool: ToolDefinition = {
      name: 'slow-tool',
      description: 'Never completes.',
      parameters: { type: 'object' },
      execute() {
        return new Promise(() => undefined)
      },
    }
    let step = 0
    const provider: Provider = {
      async request() {
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'slow-call', name: 'slow-tool', arguments: {} }],
          }
        }
        return { type: 'final', content: 'timeout observed' }
      },
    }
    const registry = createToolRegistry()
    registry.register(tool)
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry, 5),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'observe a tool timeout', { runId: ids.runId })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result.status).toBe('completed')
    expect(result.toolCalls?.[0]?.result).toEqual({
      content: 'tool timed out after 5ms',
      isError: true,
      errorCode: 'timeout',
    })
    expect(loaded.result).toEqual(result)
  })
})
