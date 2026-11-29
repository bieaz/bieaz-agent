import { describe, expect, it } from 'vitest'
import { createAgentLoop } from '../src/index.js'
import { createSession, createToolExecutor, createToolRegistry } from '../src/index.js'
import type { AgentEventMap } from '../src/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import type { Provider, ToolDefinition } from '../src/index.js'

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the input.',
  parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
  execute(input) {
    return { content: `echo:${String(input.value)}` }
  },
}

function providerScript(): Provider {
  let step = 0
  return {
    async request() {
      step++
      if (step === 1) {
        return {
          type: 'tool-calls',
          toolCalls: [{ id: '1', name: 'echo', arguments: { value: 'hello' } }],
        }
      }
      return { type: 'final', content: 'echo:hello' }
    },
  }
}

describe('agent loop', () => {
  it('runs a tool call and returns a final answer', async () => {
    const registry = createToolRegistry()
    registry.register(echoTool)
    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider: providerScript(),
      registry,
      executor: createToolExecutor(registry),
      events,
    })
    const session = createSession('test')
    const result = await loop.run(session, 'call echo')
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('echo:hello')
    expect(session.messages()).toEqual([
      { role: 'system', content: 'You are a helpful agent.' },
      { role: 'user', content: 'call echo' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: '1', name: 'echo', arguments: { value: 'hello' } }],
      },
      { role: 'tool', toolCallId: '1', name: 'echo', content: 'echo:hello', isError: false },
      { role: 'assistant', content: 'echo:hello' },
    ])
    expect(session.records().at(-1)).toEqual(
      expect.objectContaining({
        kind: 'run',
        run: expect.objectContaining({ status: 'completed', steps: 2 }),
      }),
    )
  })

  it('returns a structured error for unknown tools without throwing', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    let step = 0
    const provider: Provider = {
      async request() {
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'missing', name: 'missing', arguments: {} }],
          }
        }
        return { type: 'final', content: 'recovered' }
      },
    }
    const loop = createAgentLoop({
      provider,
      registry,
      executor: createToolExecutor(registry),
      events,
    })
    const result = await loop.run(createSession('test'), 'run')
    expect(result.status).toBe('completed')
    expect(result.toolCalls[0]?.name).toBe('missing')
  })

  it('returns a failed result when the provider request throws', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    const provider: Provider = {
      async request() {
        throw new Error('model request failed')
      },
    }
    const loop = createAgentLoop({
      provider,
      registry,
      executor: createToolExecutor(registry),
      events,
    })
    const session = createSession('provider-failure')
    let failedEvent: { sessionId: string; error: string } | undefined
    events.on('agent.failed', (event) => {
      failedEvent = event
    })

    const result = await loop.run(session, 'run')

    expect(result).toEqual({
      status: 'failed',
      steps: 1,
      answer: '',
      toolCalls: [],
      error: 'model request failed',
    })
    expect(session.messages()).toEqual([
      { role: 'system', content: 'You are a helpful agent.' },
      { role: 'user', content: 'run' },
    ])
    expect(failedEvent).toEqual({ sessionId: 'provider-failure', error: 'model request failed' })
    const runRecords = session.records().filter((record) => record.kind === 'run')
    expect(runRecords).toHaveLength(1)
    expect(runRecords[0]).toEqual(
      expect.objectContaining({
        kind: 'run',
        run: {
          status: 'failed',
          steps: 1,
          answer: '',
          toolCalls: [],
          error: 'model request failed',
        },
      }),
    )
  })

  it('stops at max steps', async () => {
    const registry = createToolRegistry()
    registry.register(echoTool)
    const events = createEventDispatcher<AgentEventMap>()
    const provider: Provider = {
      async request() {
        return {
          type: 'tool-calls',
          toolCalls: [{ id: '1', name: 'echo', arguments: { value: 'loop' } }],
        }
      },
    }
    const loop = createAgentLoop({
      provider,
      registry,
      executor: createToolExecutor(registry),
      events,
    })
    const result = await loop.run(createSession('test'), 'loop forever', { maxSteps: 2 })
    expect(result.status).toBe('max-steps-reached')
    expect(result.steps).toBe(2)
  })
})
