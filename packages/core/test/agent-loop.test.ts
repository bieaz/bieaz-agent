import { describe, expect, it } from 'vitest'
import { createAgentLoop } from '../src/index.js'
import { createSession, createToolRegistry, createToolRuntime } from '../src/index.js'
import type { AgentEventMap } from '../src/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import type { Provider, Session, ToolDefinition } from '../src/index.js'

const defaultRunOptions = { runId: 'run-test' } as const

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
      runtime: createToolRuntime(registry),
      events,
    })
    const session = createSession('test')
    const result = await loop.run(session, 'call echo', defaultRunOptions)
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
      runtime: createToolRuntime(registry),
      events,
    })
    const result = await loop.run(createSession('test'), 'run', defaultRunOptions)
    expect(result.status).toBe('completed')
    expect(result.toolCalls[0]?.call.name).toBe('missing')
  })

  it('records tool call results and the emitted event sequence', async () => {
    const registry = createToolRegistry()
    registry.register(echoTool)
    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider: providerScript(),
      runtime: createToolRuntime(registry),
      events,
    })
    const session = createSession('recorded')
    const result = await loop.run(session, 'call echo', defaultRunOptions)

    expect(result.toolCalls).toEqual([
      {
        call: { id: '1', name: 'echo', arguments: { value: 'hello' } },
        result: { content: 'echo:hello' },
        durationMs: expect.any(Number),
      },
    ])
    expect(result.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'tool.called',
      'tool.completed',
      'agent.step',
      'agent.completed',
    ])
    const run = session.records().find((record) => record.kind === 'run')?.run
    expect(run?.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'tool.called',
      'tool.completed',
      'agent.step',
      'agent.completed',
    ])
  })

  it('records stable run metadata and sequenced events', async () => {
    const registry = createToolRegistry()
    registry.register(echoTool)
    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider: providerScript(),
      runtime: createToolRuntime(registry),
      events,
    })
    const session = createSession('session-core-1')

    const result = await loop.run(session, 'call echo', { runId: 'run-core-1' })

    expect(result.runId).toBe('run-core-1')
    expect(result.sessionId).toBe('session-core-1')
    expect(Number.isNaN(Date.parse(result.startedAt))).toBe(false)
    expect(Number.isNaN(Date.parse(result.completedAt))).toBe(false)
    expect(result.events?.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6])
    expect(result.events?.every((event) => event.runId === 'run-core-1')).toBe(true)
    expect(result.events?.every((event) => !Number.isNaN(Date.parse(event.at)))).toBe(true)
    expect(
      result.events?.every((event) => {
        return (
          typeof event.payload === 'object' &&
          event.payload !== null &&
          'runId' in event.payload &&
          event.payload.runId === 'run-core-1' &&
          'sessionId' in event.payload &&
          event.payload.sessionId === 'session-core-1'
        )
      }),
    ).toBe(true)
    expect(session.records().find((record) => record.kind === 'run')?.run).toEqual(
      expect.objectContaining({
        runId: 'run-core-1',
        sessionId: 'session-core-1',
        startedAt: result.startedAt,
        completedAt: result.completedAt,
      }),
    )

    const secondLoop = createAgentLoop({
      provider: providerScript(),
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const secondResult = await secondLoop.run(createSession('session-core-2'), 'call echo', {
      runId: 'run-core-2',
    })

    expect(secondResult.runId).toBe('run-core-2')
    expect(secondResult.runId).not.toBe(result.runId)
  })

  it('records tool failures in the run record', async () => {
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
      runtime: createToolRuntime(registry),
      events,
    })
    const result = await loop.run(createSession('recorded-failure'), 'run', defaultRunOptions)

    expect(result.status).toBe('completed')
    expect(result.toolCalls[0]).toEqual(
      expect.objectContaining({
        call: { id: 'missing', name: 'missing', arguments: {} },
        result: { content: 'tool not found: missing', isError: true },
      }),
    )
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
      runtime: createToolRuntime(registry),
      events,
    })
    const session = createSession('provider-failure')
    let failedEvent: { sessionId: string; error: string } | undefined
    events.on('agent.failed', (event) => {
      failedEvent = event
    })

    const result = await loop.run(session, 'run', defaultRunOptions)

    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        steps: 1,
        toolCalls: [],
        error: 'model request failed',
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(session.messages()).toEqual([
      { role: 'system', content: 'You are a helpful agent.' },
      { role: 'user', content: 'run' },
    ])
    expect(failedEvent).toEqual({
      runId: 'run-test',
      sessionId: 'provider-failure',
      error: 'model request failed',
    })
    const runRecords = session.records().filter((record) => record.kind === 'run')
    expect(runRecords).toHaveLength(1)
    expect(runRecords[0]?.run?.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'agent.failed',
    ])
    expect(runRecords[0]).toEqual(
      expect.objectContaining({
        kind: 'run',
        run: expect.objectContaining({
          status: 'failed',
          steps: 1,
          toolCalls: [],
          error: 'model request failed',
        }),
      }),
    )
  })

  it('returns failed for invalid provider responses', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    const provider: Provider = {
      async request() {
        return null as unknown as ReturnType<Provider['request']> extends Promise<infer T>
          ? T
          : never
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })
    const result = await loop.run(createSession('invalid'), 'run', defaultRunOptions)
    expect(result.status).toBe('failed')
    expect(result.error).toBe('provider returned an invalid response')
  })

  it('returns failed for malformed final and tool-calls responses', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    let step = 0
    const provider: Provider = {
      async request() {
        step++
        if (step === 1) {
          return { type: 'final', content: 123 } as unknown as ReturnType<
            Provider['request']
          > extends Promise<infer T>
            ? T
            : never
        }
        return { type: 'tool-calls', toolCalls: 'bad' } as unknown as ReturnType<
          Provider['request']
        > extends Promise<infer T>
          ? T
          : never
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })
    const finalResult = await loop.run(createSession('bad-final'), 'run', defaultRunOptions)
    expect(finalResult.status).toBe('failed')
    expect(finalResult.error).toBe('provider returned an invalid final response')

    const toolResult = await loop.run(createSession('bad-tool-calls'), 'run', defaultRunOptions)
    expect(toolResult.status).toBe('failed')
    expect(toolResult.error).toBe('provider returned an invalid tool-calls response')
  })

  it.each([
    ['empty id', { id: '', name: 'echo', arguments: {} }],
    ['empty name', { id: 'call-1', name: '', arguments: {} }],
    ['null arguments', { id: 'call-1', name: 'echo', arguments: null }],
    ['array arguments', { id: 'call-1', name: 'echo', arguments: [] }],
  ])('returns failed for a tool call with %s', async (_label, toolCall) => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    const provider: Provider = {
      async request() {
        return {
          type: 'tool-calls',
          toolCalls: [toolCall],
        } as unknown as Awaited<ReturnType<Provider['request']>>
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })
    const session = createSession('invalid-tool-call')
    const result = await loop.run(session, 'run', defaultRunOptions)

    expect(result.status).toBe('failed')
    expect(result.error).toBe('provider returned an invalid tool-calls response')
    expect(session.messages()).toEqual([
      { role: 'system', content: 'You are a helpful agent.' },
      { role: 'user', content: 'run' },
    ])
  })

  it('returns failed for a tool-calls response with invalid content', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    const provider: Provider = {
      async request() {
        return {
          type: 'tool-calls',
          content: 123,
          toolCalls: [],
        } as unknown as Awaited<ReturnType<Provider['request']>>
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })

    const result = await loop.run(createSession('invalid-content'), 'run', defaultRunOptions)

    expect(result.status).toBe('failed')
    expect(result.error).toBe('provider returned an invalid tool-calls response')
  })

  it('returns failed when session initialization throws', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    const session: Session = {
      id: 'broken-session',
      appendMessage() {
        throw new Error('session append failed')
      },
      appendRun() {},
      messages() {
        return []
      },
      records() {
        return []
      },
    }
    const loop = createAgentLoop({
      provider: providerScript(),
      runtime: createToolRuntime(registry),
      events,
    })

    const result = await loop.run(session, 'run', defaultRunOptions)

    expect(result.status).toBe('failed')
    expect(result.error).toBe('session append failed')
  })

  it('does not duplicate an existing system message', async () => {
    const registry = createToolRegistry()
    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider: providerScript(),
      runtime: createToolRuntime(registry),
      events,
      systemPrompt: 'Ignored prompt.',
    })
    const session = createSession('existing-system')
    session.appendMessage({ role: 'system', content: 'Existing session prompt.' })
    await loop.run(session, 'call echo', defaultRunOptions)
    expect(session.messages().filter((message) => message.role === 'system')).toEqual([
      { role: 'system', content: 'Existing session prompt.' },
    ])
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
      runtime: createToolRuntime(registry),
      events,
    })
    const result = await loop.run(createSession('test'), 'loop forever', {
      ...defaultRunOptions,
      maxSteps: 2,
    })
    expect(result.status).toBe('max-steps-reached')
    expect(result.steps).toBe(2)
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
  })
})
