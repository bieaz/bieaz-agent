import { describe, expect, it, vi } from 'vitest'
import { createToolExecutor, createToolRegistry, createToolRuntime } from '../src/index.js'
import type { ToolDefinition } from '../src/index.js'

const schemaTool: ToolDefinition = {
  name: 'schema-tool',
  description: 'Validate inputs before execution.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', minLength: 2, maxLength: 5, enum: ['one', 'three'] },
      count: { type: 'integer', minimum: 1, maximum: 10 },
      ratio: { type: 'number', minimum: 0, maximum: 1 },
      enabled: { type: 'boolean' },
    },
    required: ['text', 'count'],
    additionalProperties: false,
  },
  execute: vi.fn(async () => ({ content: 'ok' })),
}

function execution(call: {
  text?: unknown
  count?: unknown
  ratio?: unknown
  enabled?: unknown
  extra?: unknown
}) {
  return createToolExecutor(createToolRegistryWith(schemaTool)).execute({
    id: 'call-1',
    name: 'schema-tool',
    arguments: call,
  })
}

function createToolRegistryWith(tool: ToolDefinition) {
  const registry = createToolRegistry()
  registry.register(tool)
  return registry
}

describe('tool executor runtime validation', () => {
  it('exposes the registry and executes through one runtime', async () => {
    const registry = createToolRegistryWith(schemaTool)
    const runtime = createToolRuntime(registry)

    expect(runtime.list()).toEqual([schemaTool])
    const result = await runtime.execute({
      id: 'runtime-call',
      name: 'schema-tool',
      arguments: { text: 'three', count: 2 },
    })
    expect(result.result).toEqual({ content: 'ok' })
  })

  it('executes valid arguments', async () => {
    const result = await execution({ text: 'three', count: 3 })
    expect(result.result.isError).toBeUndefined()
    expect(schemaTool.execute).toHaveBeenCalledWith(
      { text: 'three', count: 3 },
      { signal: expect.any(AbortSignal), timeoutMs: 5000 },
    )
  })

  it('rejects missing required arguments before execution', async () => {
    const result = await execution({ text: 'three' })
    expect(result.result).toEqual({ content: 'missing required arguments: count', isError: true })
    expect(schemaTool.execute).not.toHaveBeenCalledWith({ text: 'three' })
  })

  it('rejects unexpected arguments when additionalProperties is false', async () => {
    const result = await execution({ text: 'three', count: 1, extra: true })
    expect(result.result).toEqual({ content: 'unexpected argument: extra', isError: true })
    expect(schemaTool.execute).not.toHaveBeenCalled()
  })

  it.each([
    ['string type', { text: 1, count: 1 }, 'argument text must be a string'],
    [
      'string minLength',
      { text: 'x', count: 1 },
      'argument text must contain at least 2 character(s)',
    ],
    [
      'string maxLength',
      { text: 'eleven', count: 1 },
      'argument text must contain at most 5 character(s)',
    ],
    ['string enum', { text: 'two', count: 1 }, 'argument text must be one of: one, three'],
    ['integer type', { text: 'one', count: 1.5 }, 'argument count must be an integer'],
    ['integer minimum', { text: 'one', count: 0 }, 'argument count must be at least 1'],
    ['integer maximum', { text: 'one', count: 11 }, 'argument count must be at most 10'],
    [
      'number type',
      { text: 'one', count: 1, ratio: 'bad' },
      'argument ratio must be a finite number',
    ],
    ['number minimum', { text: 'one', count: 1, ratio: -1 }, 'argument ratio must be at least 0'],
    ['number maximum', { text: 'one', count: 1, ratio: 2 }, 'argument ratio must be at most 1'],
    [
      'boolean type',
      { text: 'one', count: 1, enabled: 'yes' },
      'argument enabled must be a boolean',
    ],
  ])('rejects %s before execution', async (_label, input, expected) => {
    const result = await execution(input)
    expect(result.result.content).toBe(expected)
    expect(result.result.isError).toBe(true)
  })

  it('rejects non-object arguments before execution', async () => {
    const registry = createToolRegistryWith(schemaTool)
    const execution = await createToolExecutor(registry).execute({
      id: 'call-2',
      name: 'schema-tool',
      arguments: null as unknown as Record<string, unknown>,
    })
    expect(execution.result).toEqual({ content: 'arguments must be an object', isError: true })
  })

  it('rejects unknown tools with a structured result', async () => {
    const execution = await createToolExecutor(createToolRegistry()).execute({
      id: 'call-3',
      name: 'missing',
      arguments: {},
    })
    expect(execution.result).toEqual({ content: 'tool not found: missing', isError: true })
  })

  it('validates nested object properties recursively', async () => {
    const tool: ToolDefinition = {
      name: 'nested-object-tool',
      description: 'Validate nested object inputs.',
      parameters: {
        type: 'object',
        properties: {
          config: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              retries: { type: 'integer', minimum: 0 },
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
        required: ['config'],
        additionalProperties: false,
      },
      execute: vi.fn(async () => ({ content: 'ok' })),
    }
    const registry = createToolRegistry()
    registry.register(tool)
    const executor = createToolExecutor(registry)

    const valid = await executor.execute({
      id: 'nested-valid',
      name: 'nested-object-tool',
      arguments: { config: { name: 'crawler', retries: 2 } },
    })
    expect(valid.result.isError).toBeUndefined()

    const missing = await executor.execute({
      id: 'nested-missing',
      name: 'nested-object-tool',
      arguments: { config: {} },
    })
    expect(missing.result).toEqual({
      content: 'missing required arguments: config.name',
      isError: true,
    })

    const unexpected = await executor.execute({
      id: 'nested-unexpected',
      name: 'nested-object-tool',
      arguments: { config: { name: 'crawler', extra: true } },
    })
    expect(unexpected.result).toEqual({
      content: 'unexpected argument: config.extra',
      isError: true,
    })
  })

  it('returns execution failures as structured results and records duration', async () => {
    const tool: ToolDefinition = {
      name: 'throwing-tool',
      description: 'Throw a structured error.',
      parameters: { type: 'object' },
      execute() {
        throw new Error('execution failed')
      },
    }
    const registry = createToolRegistry()
    registry.register(tool)
    const execution = await createToolExecutor(registry).execute({
      id: 'call-4',
      name: 'throwing-tool',
      arguments: {},
    })
    expect(execution.result).toEqual({ content: 'execution failed', isError: true })
    expect(execution.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('passes the effective signal and timeout to the tool execution context', async () => {
    const execute = vi.fn(
      (_input: Record<string, unknown>, _context?: { signal: AbortSignal; timeoutMs: number }) => ({
        content: 'context received',
      }),
    )
    const tool: ToolDefinition = {
      name: 'context-tool',
      description: 'Observe execution context.',
      parameters: { type: 'object' },
      execute,
    }
    const controller = new AbortController()
    const executor = createToolExecutor(createToolRegistryWith(tool), 5000)

    await executor.execute(
      { id: 'context-call', name: 'context-tool', arguments: {} },
      { signal: controller.signal, timeoutMs: 25 },
    )

    expect(execute).toHaveBeenCalledWith({}, { signal: expect.any(AbortSignal), timeoutMs: 25 })
  })

  it('rejects an in-flight tool execution when the caller signal aborts', async () => {
    const controller = new AbortController()
    const tool: ToolDefinition = {
      name: 'cancellable-tool',
      description: 'Wait for cancellation.',
      parameters: { type: 'object' },
      execute(_input, context) {
        return new Promise((resolve) => {
          const signal = context?.signal ?? controller.signal
          signal.addEventListener('abort', () => resolve({ content: 'late result' }), {
            once: true,
          })
        })
      },
    }
    const executor = createToolExecutor(createToolRegistryWith(tool))
    const running = executor.execute(
      { id: 'cancel-call', name: 'cancellable-tool', arguments: {} },
      { signal: controller.signal },
    )

    controller.abort('user')

    await expect(running).rejects.toMatchObject({ name: 'ToolExecutionCancelledError' })
  })

  it('returns a structured timeout error from the tool executor', async () => {
    const tool: ToolDefinition = {
      name: 'slow-tool',
      description: 'Finish after the timeout.',
      parameters: { type: 'object' },
      async execute() {
        await new Promise((resolve) => setTimeout(resolve, 100))
        return { content: 'late result' }
      },
    }
    const executor = createToolExecutor(createToolRegistryWith(tool))

    const execution = await executor.execute(
      { id: 'timeout-call', name: 'slow-tool', arguments: {} },
      { timeoutMs: 5 },
    )

    expect(execution.result).toEqual({
      content: 'tool timed out after 5ms',
      isError: true,
      errorCode: 'timeout',
    })
  })
})
