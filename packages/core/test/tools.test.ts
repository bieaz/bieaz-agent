import { describe, expect, it, vi } from 'vitest'
import {
  BALANCED_RUN_BUDGET,
  HIGH_RECALL_RUN_BUDGET,
  canonicalizeToolUrl,
  createToolExecutor,
  createToolRegistry,
  createToolRunState,
  createToolRuntime,
  normalizeToolSearchQuery,
  resolveRunBudget,
} from '../src/index.js'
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
      fields: { type: 'array', items: { type: 'string' } },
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
  fields?: unknown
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
    [
      'array type',
      { text: 'three', count: 1, fields: 'version' },
      'argument fields must be an array',
    ],
    [
      'array item type',
      { text: 'three', count: 1, fields: ['version', 1] },
      'argument fields[1] must be a string',
    ],
  ])('rejects %s before execution', async (_label, input, expected) => {
    const result = await execution(input)
    expect(result.result.content).toBe(expected)
    expect(result.result.isError).toBe(true)
  })

  it('accepts valid array arguments', async () => {
    const result = await execution({ text: 'three', count: 1, fields: ['version', 'date'] })
    expect(result.result.isError).toBeUndefined()
    expect(schemaTool.execute).toHaveBeenCalledWith(
      { text: 'three', count: 1, fields: ['version', 'date'] },
      expect.any(Object),
    )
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

describe('run budget profiles and tool run state', () => {
  it('resolves balanced and high-recall profiles with explicit overrides', () => {
    const balanced = resolveRunBudget()
    const highRecall = resolveRunBudget({ name: 'high-recall', maxSearches: 99 })
    const profileObject = resolveRunBudget({ profile: 'high-recall' })

    expect(balanced).toEqual({ profile: 'balanced', limits: BALANCED_RUN_BUDGET })
    expect(highRecall.profile).toBe('high-recall')
    expect(highRecall.limits.maxSearches).toBe(99)
    expect(profileObject.profile).toBe('high-recall')
    for (const key of [
      'maxSearches',
      'maxFetches',
      'maxRedirects',
      'maxContextBytes',
      'maxContextTokens',
      'maxRetrievalRounds',
      'maxWallTimeMs',
      'maxParallelReadOnlyCalls',
    ] as const) {
      expect(HIGH_RECALL_RUN_BUDGET[key]).toBeGreaterThan(BALANCED_RUN_BUDGET[key])
    }
  })

  it('normalizes search query keys with trim, whitespace collapse, and case folding only', () => {
    expect(normalizeToolSearchQuery('  Node.js   Fetch API  ')).toBe('node.js fetch api')
    expect(normalizeToolSearchQuery('Node.js\tFetch\nAPI')).toBe('node.js fetch api')
    expect(normalizeToolSearchQuery('Node.js/Runtime')).toBe('node.js/runtime')
  })

  it('canonicalizes URLs while keeping signed query parameters', () => {
    expect(
      canonicalizeToolUrl(
        'HTTPS://Example.COM:443/article?utm_source=news&utm_medium=email#section',
      ),
    ).toBe('https://example.com/article')
    expect(canonicalizeToolUrl('https://example.com/a?fbclid=1&gclid=2')).toBe(
      'https://example.com/a',
    )
    expect(canonicalizeToolUrl('https://nodejs.org/dist/index.json?')).toBe(
      canonicalizeToolUrl('https://nodejs.org/dist/index.json'),
    )
    expect(canonicalizeToolUrl('https://nodejs.org/dist/index.json?#section')).toBe(
      'https://nodejs.org/dist/index.json',
    )

    const signed = canonicalizeToolUrl(
      'https://example.com/a?X-Amz-Signature=sig1&X-Amz-Credential=cred',
    )
    expect(signed).toContain('X-Amz-Signature=sig1')
    expect(signed).toContain('X-Amz-Credential=cred')
  })

  it('tracks duplicates, counts, redirects, context, and wall time in one run state', () => {
    let now = 0
    const budget = resolveRunBudget({
      profile: 'balanced',
      maxSearches: 2,
      maxFetches: 2,
      maxRedirects: 2,
      maxContextBytes: 10,
      maxContextTokens: 3,
      maxWallTimeMs: 100,
    })
    const state = createToolRunState(budget, { now: () => now })

    expect(state.claimSearch('Alpha  Beta')).toEqual({ status: 'allowed' })
    expect(state.claimSearch('alpha beta')).toMatchObject({
      status: 'duplicate',
      kind: 'exact',
      similarity: 1,
    })
    expect(state.claimSearch('alpha-beta')).toMatchObject({
      status: 'duplicate',
      kind: 'near',
    })
    expect(state.claimSearch('gamma')).toEqual({ status: 'allowed' })
    expect(state.claimSearch('delta')).toMatchObject({
      status: 'budget-exhausted',
      resource: 'maxSearches',
      limit: 2,
      used: 2,
    })

    expect(state.claimFetch('https://example.com/a?utm_source=news#fragment')).toEqual({
      status: 'allowed',
    })
    expect(state.claimFetch('https://example.com/a')).toMatchObject({
      status: 'duplicate',
      kind: 'exact',
    })
    expect(state.claimFetch('https://example.com/b')).toEqual({ status: 'allowed' })
    expect(state.claimFetch('https://example.com/c')).toMatchObject({
      status: 'budget-exhausted',
      resource: 'maxFetches',
      limit: 2,
      used: 2,
    })

    expect(state.recordRedirects(1)).toEqual({ status: 'allowed' })
    expect(state.recordRedirects(1)).toEqual({ status: 'allowed' })
    expect(state.recordRedirects(1)).toMatchObject({
      status: 'budget-exhausted',
      resource: 'maxRedirects',
      limit: 2,
      used: 2,
    })

    expect(state.consumeContext(6, 2)).toEqual({ status: 'allowed' })
    expect(state.remainingContext()).toEqual({ bytes: 4, tokens: 1 })
    expect(state.consumeContext(5, 1)).toMatchObject({
      status: 'budget-exhausted',
      resource: 'maxContextBytes',
    })

    now = 100
    expect(state.checkBudget('maxWallTimeMs')).toMatchObject({
      status: 'budget-exhausted',
      resource: 'maxWallTimeMs',
      limit: 100,
      used: 100,
    })
    expect(state.remainingWallTimeMs()).toBe(0)
    expect(state.usage).toMatchObject({
      searches: 2,
      fetches: 2,
      redirects: 2,
      contextBytes: 10,
      contextTokens: 3,
      elapsedMs: 100,
    })
  })

  it('enforces the context token budget independently of bytes', () => {
    const state = createToolRunState(
      resolveRunBudget({ profile: 'balanced', maxContextBytes: 100, maxContextTokens: 2 }),
    )

    expect(state.consumeContext(4, 1)).toEqual({ status: 'allowed' })
    expect(state.consumeContext(4, 2)).toMatchObject({
      status: 'budget-exhausted',
      resource: 'maxContextTokens',
      limit: 2,
      used: 2,
    })
  })

  it('releases run state entries on dispose', () => {
    const state = createToolRunState(resolveRunBudget({ profile: 'balanced', maxSearches: 2 }))
    expect(state.claimSearch('same')).toEqual({ status: 'allowed' })
    expect(state.claimSearch('same')).toMatchObject({ status: 'duplicate', kind: 'exact' })

    state.dispose()

    expect(state.claimSearch('same')).toEqual({ status: 'allowed' })
  })

  it('releases a failed fetch claim without refunding fetch usage', () => {
    const state = createToolRunState(resolveRunBudget({ profile: 'balanced', maxFetches: 2 }))

    expect(state.claimFetch('https://example.com/a')).toEqual({ status: 'allowed' })
    expect(state.releaseFetchClaim('HTTPS://EXAMPLE.com/a?utm_source=news')).toBe(true)
    expect(state.releaseFetchClaim('https://example.com/a')).toBe(false)
    expect(state.claimFetch('https://example.com/a')).toEqual({ status: 'allowed' })
    expect(state.usage.fetches).toBe(2)
    expect(state.claimFetch('https://example.com/a')).toMatchObject({
      status: 'duplicate',
      kind: 'exact',
    })
  })

  it('claims exact extract queries once per run and clears them on dispose', () => {
    const state = createToolRunState(resolveRunBudget('balanced'))

    expect(state.claimExtract('snapshot:s1|find|rate-limit')).toEqual({ status: 'allowed' })
    expect(state.claimExtract('snapshot:s1|find|rate-limit')).toMatchObject({
      status: 'duplicate',
      kind: 'exact',
      similarity: 1,
    })
    expect(state.claimExtract('snapshot:s1|find|retry-after')).toEqual({ status: 'allowed' })

    state.dispose()

    expect(state.claimExtract('snapshot:s1|find|rate-limit')).toEqual({ status: 'allowed' })
  })

  it('enforces per-snapshot and whole-run extract attempt limits', () => {
    const state = createToolRunState(resolveRunBudget('balanced'))
    const limits = { maxCalls: 4, maxCallsPerSnapshot: 2 }

    expect(state.claimExtractAttempt('snapshot:a', limits)).toEqual({ status: 'allowed' })
    expect(state.claimExtractAttempt('snapshot:a', limits)).toEqual({ status: 'allowed' })
    expect(state.claimExtractAttempt('snapshot:a', limits)).toEqual({
      status: 'budget-exhausted',
      scope: 'snapshot',
      limit: 2,
      used: 2,
    })
    expect(state.claimExtractAttempt('snapshot:b', limits)).toEqual({ status: 'allowed' })
    expect(state.claimExtractAttempt('snapshot:b', limits)).toEqual({ status: 'allowed' })
    expect(state.claimExtractAttempt('snapshot:c', limits)).toEqual({
      status: 'budget-exhausted',
      scope: 'run',
      limit: 4,
      used: 4,
    })

    state.dispose()
    expect(state.claimExtractAttempt('snapshot:a', limits)).toEqual({ status: 'allowed' })
  })

  it('passes run state into tool execution contexts only when provided', async () => {
    const execute = vi.fn(
      (_input: Record<string, unknown>, _context?: { signal: AbortSignal; timeoutMs: number }) => ({
        content: 'ok',
      }),
    )
    const tool: ToolDefinition = {
      name: 'state-tool',
      description: 'Observe run state.',
      parameters: { type: 'object' },
      execute,
    }
    const executor = createToolExecutor(createToolRegistryWith(tool))
    const state = createToolRunState(resolveRunBudget('balanced'))

    await executor.execute(
      { id: 'state-call', name: 'state-tool', arguments: {} },
      { runState: state },
    )

    expect(execute).toHaveBeenCalledWith(
      {},
      { signal: expect.any(AbortSignal), timeoutMs: 5000, runState: state },
    )
  })

  it('caps tool execution timeout by the resolved profile budget', async () => {
    const execute = vi.fn(() => ({ content: 'ok' }))
    const tool: ToolDefinition = {
      name: 'profile-timeout-tool',
      description: 'Observe profile timeout cap.',
      parameters: { type: 'object' },
      execute,
    }
    const state = createToolRunState(resolveRunBudget('balanced'))

    await createToolExecutor(createToolRegistryWith(tool), 40_000).execute(
      { id: 'profile-timeout-call', name: 'profile-timeout-tool', arguments: {} },
      { runState: state },
    )

    expect(execute).toHaveBeenCalledWith(
      {},
      { signal: expect.any(AbortSignal), timeoutMs: 30_000, runState: state },
    )
  })

  it('returns budget-exhausted before execution when the wall budget is exhausted', async () => {
    const execute = vi.fn(() => ({ content: 'must not run' }))
    const tool: ToolDefinition = {
      name: 'budgeted-tool',
      description: 'Observe budget pre-check.',
      parameters: { type: 'object' },
      execute,
    }
    const state = createToolRunState(resolveRunBudget({ profile: 'balanced', maxWallTimeMs: 0 }))

    const execution = await createToolExecutor(createToolRegistryWith(tool)).execute(
      { id: 'budget-call', name: 'budgeted-tool', arguments: {} },
      { runState: state },
    )

    expect(execute).not.toHaveBeenCalled()
    expect(execution.result).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
    })
  })
})
