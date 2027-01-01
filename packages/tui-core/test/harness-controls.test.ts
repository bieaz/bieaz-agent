import { describe, expect, it, vi } from 'vitest'
import { toolRegistryToken } from '@crawler-agent/core/index.js'
import type { AgentCheckpoint, LlmRequest, ToolDefinition } from '@crawler-agent/core/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import type { Plugin } from '@crawler-agent/runtime/index.js'
import { createMiniHarness } from '../src/index.js'

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo a value.',
  parameters: { type: 'object' },
  execute: vi.fn(() => ({ content: 'echo' })),
}

const echoPlugin: Plugin = {
  name: 'echo-test',
  install(context) {
    context.require(toolRegistryToken).register(echoTool)
  },
}

describe('mini harness run controls', () => {
  it('passes input mode, cost estimation, and checkpoints to the agent loop', async () => {
    let receivedRequest: LlmRequest | undefined
    const checkpoints: AgentCheckpoint[] = []
    const harness = await createMiniHarness({
      provider: {
        async request(request) {
          receivedRequest = request
          return {
            type: 'final',
            content: 'existing context answer',
            usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
          }
        },
      },
    })

    try {
      const result = await harness.run('this input is not appended', {
        inputMode: 'existing',
        costEstimator: (usage) => (usage.inputTokens ?? 0) * 0.01,
        checkpoint: (checkpoint) => {
          checkpoints.push(checkpoint)
        },
      })

      expect(receivedRequest?.messages).toEqual([])
      expect(result.usage).toEqual({
        inputTokens: 4,
        outputTokens: 2,
        totalTokens: 6,
        estimatedCostUsd: 0.04,
      })
      expect(checkpoints).toEqual([
        expect.objectContaining({
          reason: 'initial-input',
          steps: 0,
          providerRequests: 0,
          toolCalls: 0,
        }),
      ])
    } finally {
      await harness.dispose()
    }
  })

  it('enforces the per-run provider request limit', async () => {
    const request = vi.fn(async () => ({ type: 'final' as const, content: 'unexpected' }))
    const harness = await createMiniHarness({ provider: { request } })

    try {
      const result = await harness.run('do not call the provider', { maxProviderRequests: 0 })

      expect(request).not.toHaveBeenCalled()
      expect(result).toEqual(
        expect.objectContaining({
          status: 'failed',
          errorCode: 'resource-limit',
          retryable: false,
        }),
      )
    } finally {
      await harness.dispose()
    }
  })

  it('enforces the per-run tool call limit', async () => {
    vi.mocked(echoTool.execute).mockClear()
    const harness = await createMiniHarness({
      provider: {
        async request() {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'echo-1', name: 'echo', arguments: {} }],
          }
        },
      },
      plugins: [echoPlugin],
    })

    try {
      const result = await harness.run('do not execute the tool', { maxToolCalls: 0 })

      expect(echoTool.execute).not.toHaveBeenCalled()
      expect(result).toEqual(
        expect.objectContaining({
          status: 'failed',
          errorCode: 'resource-limit',
          retryable: false,
        }),
      )
    } finally {
      await harness.dispose()
    }
  })

  it('uses the configured tool execution timeout for each tool call', async () => {
    const slowTool: ToolDefinition = {
      name: 'slow',
      description: 'Wait long enough to exceed the configured test timeout.',
      parameters: { type: 'object' },
      async execute() {
        await new Promise((resolve) => setTimeout(resolve, 30))
        return { content: 'finished' }
      },
    }
    const slowPlugin: Plugin = {
      name: 'slow-test',
      install(context) {
        context.require(toolRegistryToken).register(slowTool)
      },
    }
    const harness = await createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: 'slow-1', name: 'slow', arguments: {} },
        finalAnswer: () => 'done',
      }),
      plugins: [slowPlugin],
      toolTimeoutMs: 5,
    })

    try {
      const result = await harness.run('run a slow tool')
      expect(result.status).toBe('completed')
      expect(result.toolCalls[0]?.result).toMatchObject({
        isError: true,
        errorCode: 'timeout',
      })
    } finally {
      await harness.dispose()
    }
  })

  it('defaults tool calls to a 30 second timeout and runs up to 12 steps', async () => {
    const timeouts: number[] = []
    let toolSteps = 0
    const captureTool: ToolDefinition = {
      name: 'capture',
      description: 'Capture the execution context timeout.',
      parameters: { type: 'object' },
      execute(_input, context) {
        timeouts.push(context?.timeoutMs ?? -1)
        return { content: 'captured' }
      },
    }
    const capturePlugin: Plugin = {
      name: 'capture-test',
      install(context) {
        context.require(toolRegistryToken).register(captureTool)
      },
    }
    const harness = await createMiniHarness({
      provider: {
        async request(request) {
          if (request.tools.length === 0) {
            return { type: 'final', content: 'finished after default step budget' }
          }
          toolSteps++
          return {
            type: 'tool-calls',
            toolCalls: [{ id: `capture-${toolSteps}`, name: 'capture', arguments: {} }],
          }
        },
      },
      plugins: [capturePlugin],
    })

    try {
      const result = await harness.run('use the default budget')

      expect(toolSteps).toBe(12)
      expect(timeouts).toEqual(Array.from({ length: 12 }, () => 30_000))
      expect(result.status).toBe('completed')
    } finally {
      await harness.dispose()
    }
  })

  it('honors an explicit 30 second timeout override', async () => {
    const observed: number[] = []
    const captureTool: ToolDefinition = {
      name: 'capture',
      description: 'Capture the execution context timeout.',
      parameters: { type: 'object' },
      execute(_input, context) {
        observed.push(context?.timeoutMs ?? -1)
        return { content: 'captured' }
      },
    }
    const capturePlugin: Plugin = {
      name: 'capture-override-test',
      install(context) {
        context.require(toolRegistryToken).register(captureTool)
      },
    }
    const harness = await createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: 'capture-1', name: 'capture', arguments: {} },
        finalAnswer: () => 'done',
      }),
      plugins: [capturePlugin],
      toolTimeoutMs: 1_234,
    })

    try {
      await harness.run('use the explicit timeout')
      expect(observed).toEqual([1_234])
    } finally {
      await harness.dispose()
    }
  })
})
