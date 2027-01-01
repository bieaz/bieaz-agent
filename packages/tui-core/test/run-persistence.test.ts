import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { toolRegistryToken } from '@crawler-agent/core/index.js'
import type { ToolDefinition } from '@crawler-agent/core/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import type { Plugin } from '@crawler-agent/runtime/index.js'
import { createJsonlRunStore, runStorePreset } from '@crawler-agent/run-store/index.js'
import { createMiniHarness } from '../src/index.js'

const temporaryDirectories: string[] = []

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-tui-run-store-'))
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

describe('mini harness run persistence', () => {
  it('installs run-store through the runtime context and commits each harness run', async () => {
    const store = createJsonlRunStore({ rootDir: await createTemporaryDirectory() })
    const harness = await createMiniHarness({
      provider: createMockProvider({
        script: [{ response: { type: 'final', content: 'persisted harness answer' } }],
      }),
      plugins: [runStorePreset({ store })],
    })

    try {
      expect(harness.runStore).toBe(store)

      const first = await harness.run('first persisted run')
      const second = await harness.run('second persisted run')

      expect(first.status).toBe('completed')
      expect(second.status).toBe('completed')
      expect(first.runId).not.toBe(second.runId)
      expect(first.sessionId).not.toBe(second.sessionId)

      const loaded = await store.loadRun(first.runId)
      expect(loaded.result.answer).toBe('persisted harness answer')
      expect(loaded.session.messages()).toEqual([
        { role: 'system', content: 'You are a helpful agent.' },
        { role: 'user', content: 'first persisted run' },
        { role: 'assistant', content: 'persisted harness answer' },
      ])
    } finally {
      await harness.dispose()
    }
  })

  it('keeps harness memory-only when no run-store plugin is installed', async () => {
    const harness = await createMiniHarness({
      provider: createMockProvider({
        script: [{ response: { type: 'final', content: 'memory-only answer' } }],
      }),
    })

    try {
      expect(harness.runStore).toBeUndefined()
      const result = await harness.run('run without persistence')
      expect(result.status).toBe('completed')
      expect(result.answer).toBe('memory-only answer')
      expect(result.runId.length).toBeGreaterThan(0)
      expect(result.sessionId.length).toBeGreaterThan(0)
    } finally {
      await harness.dispose()
    }
  })

  it('commits failed runs and max-steps runs', async () => {
    const store = createJsonlRunStore({ rootDir: await createTemporaryDirectory() })
    const failedHarness = await createMiniHarness({
      provider: createMockProvider({ script: [{ error: new Error('provider failed') }] }),
      plugins: [runStorePreset({ store })],
    })

    try {
      const failed = await failedHarness.run('fail this run')
      expect(failed.status).toBe('failed')
      const loadedFailed = await store.loadRun(failed.runId)
      expect(loadedFailed.result.status).toBe('failed')
      expect(loadedFailed.result.error).toBe('provider failed')
    } finally {
      await failedHarness.dispose()
    }

    const echoTool: ToolDefinition = {
      name: 'echo',
      description: 'Echo the input.',
      parameters: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
      },
      execute(input) {
        return { content: String(input.value) }
      },
    }
    const echoPlugin: Plugin = {
      name: 'echo-test',
      install(context) {
        context.require(toolRegistryToken).register(echoTool)
      },
    }
    const maxStepsHarness = await createMiniHarness({
      provider: createMockProvider({
        script: [
          {
            response: {
              type: 'tool-calls',
              toolCalls: [{ id: 'loop-1', name: 'echo', arguments: { value: 'again' } }],
            },
          },
          {
            response: {
              type: 'tool-calls',
              toolCalls: [{ id: 'loop-2', name: 'echo', arguments: { value: 'still looping' } }],
            },
          },
        ],
      }),
      plugins: [runStorePreset({ store }), echoPlugin],
      maxSteps: 1,
    })

    try {
      const maxSteps = await maxStepsHarness.run('do not finish')
      expect(maxSteps.status).toBe('max-steps-reached')
      const loadedMaxSteps = await store.loadRun(maxSteps.runId)
      expect(loadedMaxSteps.result.status).toBe('max-steps-reached')
    } finally {
      await maxStepsHarness.dispose()
    }
  })

  it('exposes API-level cancellation and persists the cancelled Run', async () => {
    const store = createJsonlRunStore({ rootDir: await createTemporaryDirectory() })
    let notifyStarted!: () => void
    const providerStarted = new Promise<void>((resolve) => {
      notifyStarted = resolve
    })
    const harness = await createMiniHarness({
      provider: {
        async request(_request, options) {
          notifyStarted()
          await new Promise<void>((resolve) => {
            options?.signal?.addEventListener('abort', () => resolve(), { once: true })
          })
          return { type: 'final', content: 'late answer' }
        },
      },
      plugins: [runStorePreset({ store })],
    })

    try {
      const controller = new AbortController()
      const running = harness.run('cancel this harness run', { signal: controller.signal })
      await providerStarted
      controller.abort('user')
      const result = await running

      expect(result).toEqual(
        expect.objectContaining({
          status: 'cancelled',
          cancelReason: 'user',
          toolCalls: [],
        }),
      )
      expect(result).not.toHaveProperty('answer')
      expect(result).not.toHaveProperty('error')

      const loaded = await store.loadRun(result.runId)
      expect(loaded.result).toEqual(result)
      expect(loaded.events.map((event) => event.type)).toEqual([
        'agent.started',
        'agent.step',
        'provider.attempt.started',
        'agent.cancelled',
      ])
    } finally {
      await harness.dispose()
    }
  })

  it('exposes an API-level Run timeout without treating it as a provider failure', async () => {
    const store = createJsonlRunStore({ rootDir: await createTemporaryDirectory() })
    const harness = await createMiniHarness({
      provider: {
        async request() {
          await new Promise((resolve) => setTimeout(resolve, 50))
          return { type: 'final', content: 'too late' }
        },
      },
      plugins: [runStorePreset({ store })],
    })

    try {
      const result = await harness.run('time out this harness run', { timeoutMs: 5 })

      expect(result).toEqual(
        expect.objectContaining({
          status: 'cancelled',
          cancelReason: 'timeout',
        }),
      )
      expect(result).not.toHaveProperty('answer')
      expect(result).not.toHaveProperty('error')

      const loaded = await store.loadRun(result.runId)
      expect(loaded.result).toEqual(result)
      expect(loaded.result.status).toBe('cancelled')
      expect(loaded.result.cancelReason).toBe('timeout')
    } finally {
      await harness.dispose()
    }
  })

  it('passes the installed run store as the artifact store to tool execution', async () => {
    const store = createJsonlRunStore({ rootDir: await createTemporaryDirectory() })
    const artifactTool: ToolDefinition = {
      name: 'artifact-test',
      description: 'Write and read an artifact.',
      parameters: { type: 'object' },
      async execute(_input, context) {
        if (context?.artifactStore === undefined) {
          return { content: 'artifact store unavailable', isError: true }
        }
        const saved = await context.artifactStore.put('artifact payload')
        const read = await context.artifactStore.get(saved.ref)
        return { content: JSON.stringify({ ref: saved.ref, read }) }
      },
    }
    const artifactPlugin: Plugin = {
      name: 'artifact-test',
      install(context) {
        context.require(toolRegistryToken).register(artifactTool)
      },
    }
    const harness = await createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: 'artifact-1', name: 'artifact-test', arguments: {} },
        finalAnswer: () => 'artifact done',
      }),
      plugins: [runStorePreset({ store }), artifactPlugin],
    })

    try {
      const result = await harness.run('write an artifact')
      const toolPayload = JSON.parse(result.toolCalls[0]?.result.content ?? '{}') as {
        ref?: string
        read?: string
      }

      expect(result.status).toBe('completed')
      expect(toolPayload).toEqual({
        ref: expect.stringMatching(/^\.artifacts\//u),
        read: 'artifact payload',
      })
      expect(await store.get(toolPayload.ref ?? '')).toBe('artifact payload')
    } finally {
      await harness.dispose()
    }
  })
})
