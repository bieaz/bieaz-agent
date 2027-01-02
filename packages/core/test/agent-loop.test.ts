import { describe, expect, it, vi } from 'vitest'
import { createAgentLoop } from '../src/index.js'
import { createSession, createToolRegistry, createToolRuntime } from '../src/index.js'
import type { AgentEventMap } from '../src/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import type {
  LlmRequest,
  Provider,
  Session,
  ToolArtifactStore,
  ToolDefinition,
  ToolExecutionContext,
} from '../src/index.js'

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
      'provider.attempt.started',
      'provider.attempt.completed',
      'tool.called',
      'tool.completed',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.completed',
      'agent.completed',
    ])
    const run = session.records().find((record) => record.kind === 'run')?.run
    expect(run?.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.completed',
      'tool.called',
      'tool.completed',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.completed',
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
    expect(result.events?.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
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

  it('records task, attempt, context, timing, and tool result relationships', async () => {
    const registry = createToolRegistry()
    registry.register(echoTool)
    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider: providerScript(),
      runtime: createToolRuntime(registry),
      events,
    })

    const result = await loop.run(createSession('session-related'), 'call echo', {
      runId: 'run-related',
      taskId: 'task-related',
    })

    expect(result.taskId).toBe('task-related')
    expect(result.events?.every((event) => event.taskId === 'task-related')).toBe(true)

    const attemptEvents = result.events?.filter((event) => event.type.startsWith('provider.')) ?? []
    expect(attemptEvents).toHaveLength(4)
    const startingAttempt = attemptEvents[0]?.payload as {
      attemptId?: string
      contextComposition?: Record<string, unknown>
    }
    const completingAttempt = attemptEvents[1]?.payload as {
      attemptId?: string
      timingBreakdown?: { stages?: readonly { stage?: string }[]; totalMs?: number }
    }
    expect(startingAttempt.attemptId).toEqual(expect.any(String))
    expect(startingAttempt.attemptId).toBe(completingAttempt.attemptId)
    expect(startingAttempt.contextComposition).toMatchObject({
      systemPrompt: { bytes: expect.any(Number), estimatedTokens: expect.any(Number) },
      messages: { bytes: expect.any(Number), estimatedTokens: expect.any(Number) },
      toolSchema: { bytes: expect.any(Number), estimatedTokens: expect.any(Number) },
      toolResults: { bytes: 0, estimatedTokens: 0 },
      raw: { bytes: expect.any(Number), estimatedTokens: expect.any(Number) },
      projected: { bytes: expect.any(Number), estimatedTokens: expect.any(Number) },
    })
    expect(completingAttempt.timingBreakdown?.stages?.map((stage) => stage.stage)).toContain(
      'provider-request',
    )

    const toolCompleted = result.events?.find((event) => event.type === 'tool.completed')
    expect(toolCompleted?.payload).toEqual(
      expect.objectContaining({
        step: 1,
        callId: '1',
        attemptId: startingAttempt.attemptId,
        rawResultBytes: Buffer.byteLength('echo:hello'),
        providerContextBytes: Buffer.byteLength('echo:hello'),
        truncated: false,
        terminationReason: 'completed',
        artifactRefs: [],
      }),
    )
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
    let failedEvent:
      | {
          sessionId: string
          error: string
          errorCode: string
          retryable: boolean
          attempts: number
        }
      | undefined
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
      errorCode: 'unknown',
      retryable: false,
      attempts: 1,
    })
    const runRecords = session.records().filter((record) => record.kind === 'run')
    expect(runRecords).toHaveLength(1)
    expect(runRecords[0]?.run?.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.failed',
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
    expect(result.partial).toBe(true)
    expect(result.steps).toBe(3)
    expect(result.events?.map((event) => event.type)).toContain('agent.max-steps-reached')
    expect(result.events?.at(-1)?.type).toBe('agent.max-steps-reached')
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
  })

  it('performs one compressed tool-free finalization when max steps is reached', async () => {
    const registry = createToolRegistry()
    registry.register(echoTool)
    const events = createEventDispatcher<AgentEventMap>()
    const finalRequests: LlmRequest[] = []
    let requests = 0
    const provider: Provider = {
      async request(request) {
        requests++
        if (request.tools.length === 0) {
          finalRequests.push(request)
          return { type: 'final', content: 'partial answer from gathered evidence' }
        }
        return {
          type: 'tool-calls',
          toolCalls: [{ id: `call-${requests}`, name: 'echo', arguments: { value: 'evidence' } }],
        }
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })

    const result = await loop.run(createSession('max-steps-finalization'), 'loop forever', {
      ...defaultRunOptions,
      maxSteps: 2,
    })

    expect(requests).toBe(3)
    expect(finalRequests).toHaveLength(1)
    expect(finalRequests[0]?.tools).toEqual([])
    expect(finalRequests[0]?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'user',
          content: 'loop forever',
        }),
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('Do not call any tools'),
        }),
        expect.objectContaining({
          role: 'tool',
        }),
      ]),
    )
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('partial answer from gathered evidence')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('max-steps-reached')
    expect(result.evidence?.uncertainty).toContain('max steps')
  })

  it('does not force tool-free finalization when wall time is only at soft pressure', async () => {
    let fakeNow = 0
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow)
    try {
      const registry = createToolRegistry()
      registry.register({
        name: 'advance-clock',
        description: 'Advance the wall clock and return evidence.',
        parameters: { type: 'object' },
        execute() {
          fakeNow += 850
          return {
            content: 'evidence from the clock tool',
            sources: [
              {
                sourceId: 'source:clock',
                title: 'Clock evidence',
                url: 'https://evidence.example/clock',
              },
            ],
          }
        },
      })
      const requests: LlmRequest[] = []
      const provider: Provider = {
        async request(request) {
          requests.push({ ...request, messages: structuredClone(request.messages) })
          if (requests.length === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'clock-1', name: 'advance-clock', arguments: {} }],
            }
          }
          return { type: 'final', content: 'wall pressure handled without forced finalization' }
        },
      }
      const loop = createAgentLoop({
        provider,
        runtime: createToolRuntime(registry),
        events: createEventDispatcher<AgentEventMap>(),
      })

      const result = await loop.run(createSession('soft-wall-finalization'), 'research', {
        runId: 'soft-wall-finalization-run',
        maxSteps: 5,
        budgetOverride: { maxWallTimeMs: 1_000 },
      })

      expect(requests.map((request) => request.tools.length)).toEqual([1, 1])
      expect(JSON.stringify(requests[1]?.messages)).toContain('Budget pressure (wall-time)')
      expect(result.status).toBe('completed')
      expect(result.answer).toBe('wall pressure handled without forced finalization')
      expect(result.partial).not.toBe(true)
      expect(result.completionReason).toBe('completed')
      expect(result.toolCalls).toHaveLength(1)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('returns cancelled without requesting the provider when the run is already aborted', async () => {
    const request = vi.fn(async () => ({ type: 'final' as const, content: 'must not run' }))
    const loop = createAgentLoop({
      provider: { request },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const controller = new AbortController()
    controller.abort('user')
    const session = createSession('cancelled-before-start')

    const result = await loop.run(session, 'cancel me', {
      runId: 'cancelled-run',
      signal: controller.signal,
    })

    expect(request).not.toHaveBeenCalled()
    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        steps: 0,
        toolCalls: [],
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
    expect(result.events?.map((event) => event.type)).toEqual(['agent.started', 'agent.cancelled'])
    expect(session.records().at(-1)).toEqual(
      expect.objectContaining({
        kind: 'run',
        run: expect.objectContaining({ status: 'cancelled', cancelReason: 'user' }),
      }),
    )
  })

  it('stops waiting for the provider and cancels the run when the signal aborts', async () => {
    const controller = new AbortController()
    let providerCalls = 0
    const provider: Provider = {
      async request() {
        providerCalls++
        await new Promise<void>((resolve) => {
          controller.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        return { type: 'final', content: 'late provider result' }
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession('cancelled-provider')
    const running = loop.run(session, 'wait for provider', {
      runId: 'provider-cancel-run',
      signal: controller.signal,
    })

    await vi.waitFor(() => expect(providerCalls).toBe(1))
    controller.abort('user')
    const result = await running

    expect(providerCalls).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        steps: 1,
        toolCalls: [],
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'agent.cancelled',
    ])
  })

  it('returns cancelled with a timeout reason when the run budget expires', async () => {
    const provider: Provider = {
      async request() {
        await new Promise((resolve) => setTimeout(resolve, 100))
        return { type: 'final', content: 'too late' }
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(createSession('timed-out-run'), 'timeout', {
      runId: 'timeout-run',
      timeoutMs: 10,
    })

    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'timeout',
        steps: 1,
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
  })

  it('passes cancellation to an in-flight tool and records tool.cancelled without a result', async () => {
    const controller = new AbortController()
    let providerCalls = 0
    let toolStarted = false
    let toolContext: ToolExecutionContext | undefined
    const tool: ToolDefinition = {
      name: 'cancellable-tool',
      description: 'Wait for the run to cancel.',
      parameters: { type: 'object' },
      execute(_input, context) {
        toolStarted = true
        toolContext = context
        return new Promise((resolve) => {
          context?.signal.addEventListener('abort', () => resolve({ content: 'late result' }), {
            once: true,
          })
        })
      },
    }
    const registry = createToolRegistry()
    registry.register(tool)
    const provider: Provider = {
      async request() {
        providerCalls++
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'tool-call-1', name: 'cancellable-tool', arguments: {} }],
        }
      },
    }
    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })
    const session = createSession('cancelled-tool')
    const running = loop.run(session, 'cancel the tool', {
      runId: 'cancelled-tool-run',
      signal: controller.signal,
    })

    await vi.waitFor(() => expect(toolStarted).toBe(true))
    expect(toolContext?.signal).toBeInstanceOf(AbortSignal)
    controller.abort('user')
    const result = await running

    expect(providerCalls).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        steps: 1,
        toolCalls: [],
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
    expect(session.messages()).toEqual([
      { role: 'system', content: 'You are a helpful agent.' },
      { role: 'user', content: 'cancel the tool' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'tool-call-1', name: 'cancellable-tool', arguments: {} }],
      },
    ])
    expect(result.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.completed',
      'tool.called',
      'tool.cancelled',
      'agent.cancelled',
    ])
    expect(result.events?.find((event) => event.type === 'tool.cancelled')?.payload).toEqual({
      runId: 'cancelled-tool-run',
      sessionId: 'cancelled-tool',
      step: 1,
      attemptId: expect.any(String),
      callId: 'tool-call-1',
      name: 'cancellable-tool',
      durationMs: expect.any(Number),
      cancelReason: 'user',
    })
  })

  it('passes the artifact store to tools in the real runtime execution path', async () => {
    let receivedContext: ToolExecutionContext | undefined
    const registry = createToolRegistry()
    registry.register({
      name: 'artifact-aware',
      description: 'Capture tool execution context.',
      parameters: { type: 'object' },
      execute(_input, context) {
        receivedContext = context
        return { content: 'ok' }
      },
    })
    const artifactStore: ToolArtifactStore = {
      async put() {
        return {
          ref: '.artifacts/test.txt',
          bytes: 1,
          estimatedTokens: 1,
          status: 'created',
          dedupeReason: 'new-content',
        }
      },
      async get() {
        return ''
      },
    }
    let step = 0
    const loop = createAgentLoop({
      provider: {
        async request() {
          step++
          if (step === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'artifact-call', name: 'artifact-aware', arguments: {} }],
            }
          }
          return { type: 'final', content: 'done' }
        },
      },
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })

    await loop.run(createSession('artifact-context'), 'run', {
      runId: 'artifact-context-run',
      artifactStore,
    })

    expect(receivedContext?.artifactStore).toBe(artifactStore)
  })

  it('passes the run cancellation signal to provider requests', async () => {
    const controller = new AbortController()
    let requestSignal: AbortSignal | undefined
    const loop = createAgentLoop({
      provider: {
        async request(_request, options) {
          requestSignal = options?.signal
          return { type: 'final', content: 'done' }
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    await loop.run(createSession('provider-signal'), 'run', {
      runId: 'provider-signal-run',
      signal: controller.signal,
    })

    expect(requestSignal).toBeInstanceOf(AbortSignal)
    expect(requestSignal?.aborted).toBe(false)
  })
})
