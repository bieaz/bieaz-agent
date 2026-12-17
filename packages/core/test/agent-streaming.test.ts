import { describe, expect, it } from 'vitest'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import {
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
} from '../src/index.js'
import type {
  AgentEventMap,
  LlmRequest,
  Provider,
  ProviderStreamEvent,
  StreamingProvider,
  ToolDefinition,
} from '../src/index.js'

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the value.',
  parameters: { type: 'object', properties: { value: { type: 'string' } } },
  execute(input) {
    return { content: `echo:${String(input.value)}` }
  },
}

function createStreamingLoop(
  provider: StreamingProvider,
  events = createEventDispatcher<AgentEventMap>(),
) {
  const registry = createToolRegistry()
  registry.register(echoTool)
  return {
    events,
    loop: createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    }),
  }
}

function textStream(...deltas: string[]): readonly ProviderStreamEvent[] {
  return deltas.map((delta) => ({ type: 'text-delta', delta }))
}

describe('agent streaming', () => {
  it('streams text deltas, aggregates usage, and injects a cost estimator', async () => {
    const requests: LlmRequest[] = []
    const provider: StreamingProvider = {
      async request() {
        throw new Error('request should not be used by a streaming provider')
      },
      async *stream(request) {
        requests.push(request)
        yield* textStream('Hel', 'lo')
        yield {
          type: 'usage',
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        }
      },
    }
    const { events, loop } = createStreamingLoop(provider)
    const deltas: string[] = []
    events.on('agent.delta', (event) => {
      deltas.push(`${event.step}:${event.delta}`)
    })

    const result = await loop.run(createSession('stream-text'), 'stream this', {
      runId: 'stream-text-run',
      costEstimator: (usage) => (usage.inputTokens ?? 0) * 0.01 + (usage.outputTokens ?? 0) * 0.02,
    })

    expect(result.status).toBe('completed')
    expect(result.answer).toBe('Hello')
    expect(deltas).toEqual(['1:Hel', '1:lo'])
    expect(requests).toHaveLength(1)
    expect(result.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      estimatedCostUsd: 0.2,
    })
    expect(result.metrics).toEqual(
      expect.objectContaining({
        providerAttempts: 1,
        providerRetries: 0,
        toolCalls: 0,
      }),
    )
    expect(result.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'agent.delta',
      'agent.delta',
      'provider.attempt.usage',
      'provider.attempt.completed',
      'agent.completed',
    ])
  })

  it('assembles streamed tool call fragments before executing the tool', async () => {
    let requests = 0
    const provider: StreamingProvider = {
      async request() {
        throw new Error('request should not be used by a streaming provider')
      },
      async *stream() {
        requests++
        if (requests === 1) {
          yield { type: 'text-delta', delta: 'I will call echo.' }
          yield {
            type: 'tool-call-delta',
            index: 0,
            id: 'call-1',
            name: 'echo',
            argumentsDelta: '{"value":',
          }
          yield {
            type: 'tool-call-delta',
            index: 0,
            argumentsDelta: '"streamed"}',
          }
          yield {
            type: 'usage',
            usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
          }
          return
        }
        yield* textStream('done')
        yield {
          type: 'usage',
          usage: { inputTokens: 4, outputTokens: 1, totalTokens: 5 },
        }
      },
    }
    const { loop } = createStreamingLoop(provider)

    const result = await loop.run(createSession('stream-tool'), 'stream a tool', {
      runId: 'stream-tool-run',
    })

    expect(result.status).toBe('completed')
    expect(result.answer).toBe('done')
    expect(result.toolCalls).toEqual([
      expect.objectContaining({
        call: { id: 'call-1', name: 'echo', arguments: { value: 'streamed' } },
        result: { content: 'echo:streamed' },
      }),
    ])
    expect(result.usage).toEqual({
      inputTokens: 7,
      outputTokens: 3,
      totalTokens: 10,
    })
    expect(result.metrics).toEqual(
      expect.objectContaining({
        providerAttempts: 2,
        providerRetries: 0,
        toolCalls: 1,
      }),
    )
  })

  it('cancels while waiting for the next stream event', async () => {
    const controller = new AbortController()
    let streamStarted!: () => void
    const started = new Promise<void>((resolve) => {
      streamStarted = resolve
    })
    const provider: StreamingProvider = {
      async request() {
        throw new Error('request should not be used by a streaming provider')
      },
      async *stream() {
        streamStarted()
        await new Promise<void>(() => undefined)
        yield { type: 'text-delta', delta: 'late' }
      },
    }
    const { loop } = createStreamingLoop(provider)

    const running = loop.run(createSession('stream-cancel'), 'cancel', {
      runId: 'stream-cancel-run',
      signal: controller.signal,
    })
    await started
    controller.abort('user')
    const result = await running

    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
      }),
    )
  })
})
