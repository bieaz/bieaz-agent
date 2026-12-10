import { describe, expect, it } from 'vitest'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import {
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
} from '../src/index.js'
import type { AgentCheckpoint, AgentEventMap, Provider, ToolDefinition } from '../src/index.js'

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the value.',
  parameters: {
    type: 'object',
    properties: { value: { type: 'string' } },
    required: ['value'],
  },
  execute(input) {
    return { content: `echo:${String(input.value)}` }
  },
}

function createLoop(provider: Provider) {
  const registry = createToolRegistry()
  registry.register(echoTool)
  return createAgentLoop({
    provider,
    runtime: createToolRuntime(registry),
    events: createEventDispatcher<AgentEventMap>(),
  })
}

describe('agent execution control', () => {
  it('uses an existing session without appending the input twice', async () => {
    const provider: Provider = {
      async request() {
        return { type: 'final', content: 'continued' }
      },
    }
    const session = createSession('existing-session')
    session.appendMessage({ role: 'system', content: 'resume prompt' })
    session.appendMessage({ role: 'user', content: 'original input' })

    const result = await createLoop(provider).run(session, 'original input', {
      runId: 'existing-run',
      inputMode: 'existing',
    })

    expect(result.status).toBe('completed')
    expect(session.messages()).toEqual([
      { role: 'system', content: 'resume prompt' },
      { role: 'user', content: 'original input' },
      { role: 'assistant', content: 'continued' },
    ])
  })

  it('emits checkpoints only after safe execution boundaries', async () => {
    let request = 0
    const provider: Provider = {
      async request() {
        request++
        if (request === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'one' } }],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const checkpoints: AgentCheckpoint[] = []
    const session = createSession('checkpoint-session')

    const result = await createLoop(provider).run(session, 'checkpoint', {
      runId: 'checkpoint-run',
      checkpoint(checkpoint) {
        checkpoints.push(checkpoint)
      },
    })

    expect(result.status).toBe('completed')
    expect(checkpoints.map((checkpoint) => checkpoint.reason)).toEqual([
      'initial-input',
      'tool-batch',
      'before-provider-request',
    ])
    expect(checkpoints[0]).toEqual(
      expect.objectContaining({ steps: 0, providerRequests: 0, toolCalls: 0 }),
    )
    expect(checkpoints[1]).toEqual(
      expect.objectContaining({ steps: 1, providerRequests: 1, toolCalls: 1 }),
    )
    expect(checkpoints[1]?.sessionRecords.at(-1)).toEqual(
      expect.objectContaining({
        kind: 'message',
        message: expect.objectContaining({ role: 'tool', toolCallId: 'call-1' }),
      }),
    )
    expect(checkpoints[2]).toEqual(
      expect.objectContaining({ steps: 1, providerRequests: 1, toolCalls: 1 }),
    )
  })

  it('includes call ids in tool lifecycle events', async () => {
    let request = 0
    const provider: Provider = {
      async request() {
        request++
        if (request === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'one' } }],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const events = createEventDispatcher<AgentEventMap>()
    const registry = createToolRegistry()
    registry.register(echoTool)
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events,
    })
    const seen: string[] = []
    events.on('tool.called', (event) => seen.push(`called:${event.callId}`))
    events.on('tool.completed', (event) => seen.push(`completed:${event.callId}`))

    await loop.run(createSession('tool-events'), 'run', { runId: 'tool-events-run' })

    expect(seen).toEqual(['called:call-1', 'completed:call-1'])
  })

  it('fails with resource-limit before exceeding the provider request budget', async () => {
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'one' } }],
          }
        }
        return { type: 'final', content: 'must not happen' }
      },
    }

    const result = await createLoop(provider).run(createSession('provider-budget'), 'run', {
      runId: 'provider-budget-run',
      maxProviderRequests: 1,
    })

    expect(requests).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        retryable: false,
      }),
    )
  })

  it('fails with resource-limit before exceeding the tool call budget', async () => {
    const provider: Provider = {
      async request() {
        return {
          type: 'tool-calls',
          toolCalls: [
            { id: 'call-1', name: 'echo', arguments: { value: 'one' } },
            { id: 'call-2', name: 'echo', arguments: { value: 'two' } },
          ],
        }
      },
    }
    const registry = createToolRegistry()
    let executions = 0
    registry.register({
      ...echoTool,
      execute(input) {
        executions++
        return { content: `echo:${String(input.value)}` }
      },
    })
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(createSession('tool-budget'), 'run', {
      runId: 'tool-budget-run',
      maxToolCalls: 1,
    })

    expect(executions).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        retryable: false,
      }),
    )
    expect(result.toolCalls).toHaveLength(1)
  })
})
