import { describe, expect, it } from 'vitest'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import {
  createAgentLoop,
  createBudgetExhaustedToolResult,
  createDuplicateToolResult,
  createSession,
  createToolRegistry,
  createToolRuntime,
  ProviderRequestError,
  resolveRunBudget,
  resolveToolProfileBudget,
} from '../src/index.js'
import type {
  AgentCheckpoint,
  AgentEventMap,
  LlmRequest,
  Provider,
  ToolDefinition,
} from '../src/index.js'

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

function createSearchFixtureTool(onSearch: (query: string) => void): ToolDefinition {
  return {
    name: 'websearch',
    description: 'Search fixture using the run-scoped claim.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
    execute(input, context) {
      const query = String(input.query)
      const claim = context?.runState?.claimSearch(query)
      if (claim?.status === 'duplicate') return createDuplicateToolResult(claim)
      if (claim?.status === 'budget-exhausted') return createBudgetExhaustedToolResult(claim)
      onSearch(query)
      return { content: `results:${query}` }
    },
  }
}

function createFetchFixtureTool(
  onFetch: (url: string, redirects: number) => void,
  redirectsFor: (url: string) => number = () => 0,
): ToolDefinition {
  return {
    name: 'fetch_page',
    description: 'Fetch fixture using the run-scoped claim.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
    execute(input, context) {
      const url = String(input.url)
      const claim = context?.runState?.claimFetch(url)
      if (claim?.status === 'duplicate') return createDuplicateToolResult(claim)
      if (claim?.status === 'budget-exhausted') return createBudgetExhaustedToolResult(claim)
      const redirects = redirectsFor(url)
      const recorded = context?.runState?.recordRedirects(redirects)
      if (recorded?.status === 'budget-exhausted') return createBudgetExhaustedToolResult(recorded)
      onFetch(url, redirects)
      return { content: `page:${url}` }
    },
  }
}

function createRunLoop(tools: readonly ToolDefinition[], provider: Provider) {
  const registry = createToolRegistry()
  for (const tool of tools) {
    registry.register(tool)
  }
  return createAgentLoop({
    provider,
    runtime: createToolRuntime(registry),
    events: createEventDispatcher<AgentEventMap>(),
  })
}

describe('agent run budgets, dedupe, and read-only parallelism', () => {
  it('skips repeated and near-duplicate search queries within one run', async () => {
    const searches: string[] = []
    let request = 0
    const provider: Provider = {
      async request() {
        request++
        if (request === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'search-1', name: 'websearch', arguments: { query: 'node js fetch api' } },
            ],
          }
        }
        if (request === 2) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'search-2', name: 'websearch', arguments: { query: 'node.js fetch API' } },
            ],
          }
        }
        if (request === 3) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'search-3', name: 'websearch', arguments: { query: '  NODE JS FETCH API  ' } },
            ],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const loop = createRunLoop([createSearchFixtureTool((query) => searches.push(query))], provider)
    const result = await loop.run(createSession('dedupe-search'), 'search', {
      runId: 'dedupe-search-run',
    })

    expect(result.status).toBe('completed')
    expect(searches).toEqual(['node js fetch api'])
    expect(result.toolCalls).toHaveLength(3)
    expect(result.toolCalls[1]?.result).toMatchObject({
      duplicate: 'near',
      duplicateSimilarity: expect.any(Number),
    })
    expect(result.toolCalls[2]?.result).toMatchObject({
      duplicate: 'exact',
      duplicateSimilarity: 1,
    })
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'tool.skipped',
          payload: expect.objectContaining({ reason: 'near-duplicate' }),
        }),
        expect.objectContaining({
          type: 'tool.skipped',
          payload: expect.objectContaining({ reason: 'duplicate' }),
        }),
      ]),
    )
  })

  it('skips normalized duplicate fetch URLs within one run', async () => {
    const fetches: string[] = []
    let request = 0
    const provider: Provider = {
      async request() {
        request++
        if (request === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'fetch-1',
                name: 'fetch_page',
                arguments: { url: 'https://EXAMPLE.com:443/article?utm_source=news#section' },
              },
            ],
          }
        }
        if (request === 2) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'fetch-2',
                name: 'fetch_page',
                arguments: { url: 'https://example.com/article' },
              },
            ],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const loop = createRunLoop([createFetchFixtureTool((url) => fetches.push(url))], provider)
    const result = await loop.run(createSession('dedupe-fetch'), 'fetch', {
      runId: 'dedupe-fetch-run',
    })

    expect(result.status).toBe('completed')
    expect(fetches).toHaveLength(1)
    expect(result.toolCalls[1]?.result).toMatchObject({ duplicate: 'exact' })
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'tool.skipped',
          payload: expect.objectContaining({ reason: 'duplicate' }),
        }),
      ]),
    )
  })

  it('records the resolved profile in events and supports profile overrides', async () => {
    const balanced = resolveRunBudget('balanced')
    const highRecall = resolveRunBudget('high-recall')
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
      expect(highRecall.limits[key]).toBeGreaterThan(balanced.limits[key])
    }

    const provider: Provider = {
      async request() {
        return { type: 'final', content: 'done' }
      },
    }
    const result = await createRunLoop([], provider).run(createSession('budget-profile'), 'run', {
      runId: 'budget-profile-run',
      budgetProfile: 'high-recall',
      budgetOverride: { maxSearches: 3 },
      budget: { maxFetches: 2 },
    })

    const started = result.events?.find((event) => event.type === 'agent.started')
    expect(started?.payload).toEqual(
      expect.objectContaining({
        budget: {
          profile: 'high-recall',
          limits: { ...highRecall.limits, maxSearches: 3, maxFetches: 2 },
          toolProfile: resolveToolProfileBudget('high-recall'),
        },
      }),
    )
  })

  it('stops the run when maxSearches is exhausted', async () => {
    let requests = 0
    const searches: string[] = []
    const provider: Provider = {
      async request() {
        requests++
        return {
          type: 'tool-calls',
          toolCalls: [
            {
              id: `search-${requests}`,
              name: 'websearch',
              arguments: { query: `query ${requests}` },
            },
          ],
        }
      },
    }
    const result = await createRunLoop(
      [createSearchFixtureTool((query) => searches.push(query))],
      provider,
    ).run(createSession('search-budget'), 'search', {
      runId: 'search-budget-run',
      maxSteps: 5,
      budgetOverride: { maxSearches: 1 },
    })

    expect(requests).toBe(3)
    expect(searches).toEqual(['query 1'])
    expect(result.toolCalls[1]?.result).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
    })
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        completionReason: 'budget-exhausted',
        partial: true,
      }),
    )
    expect(result.status === 'failed' ? result.error : '').toContain('maxSearches')
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'tool.skipped',
          payload: expect.objectContaining({ reason: 'budget-exhausted' }),
        }),
      ]),
    )
  })

  it('stops the run when maxFetches is exhausted', async () => {
    let requests = 0
    const fetches: string[] = []
    const provider: Provider = {
      async request() {
        requests++
        return {
          type: 'tool-calls',
          toolCalls: [
            {
              id: `fetch-${requests}`,
              name: 'fetch_page',
              arguments: { url: `https://example.com/${requests}` },
            },
          ],
        }
      },
    }
    const result = await createRunLoop(
      [createFetchFixtureTool((url) => fetches.push(url))],
      provider,
    ).run(createSession('fetch-budget'), 'fetch', {
      runId: 'fetch-budget-run',
      maxSteps: 5,
      budgetOverride: { maxFetches: 0 },
    })

    expect(requests).toBe(1)
    expect(fetches).toEqual([])
    expect(result.toolCalls[0]?.result).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
    })
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        completionReason: 'budget-exhausted',
      }),
    )
    expect(result.status === 'failed' ? result.error : '').toContain('maxFetches')
  })

  it('stops the run when redirect hops exceed maxRedirects', async () => {
    let requests = 0
    const fetches: string[] = []
    const provider: Provider = {
      async request() {
        requests++
        return {
          type: 'tool-calls',
          toolCalls: [
            {
              id: `fetch-${requests}`,
              name: 'fetch_page',
              arguments: { url: `https://example.com/page-${requests}` },
            },
          ],
        }
      },
    }
    const result = await createRunLoop(
      [
        createFetchFixtureTool(
          (url) => fetches.push(url),
          () => 1,
        ),
      ],
      provider,
    ).run(createSession('redirect-budget'), 'fetch', {
      runId: 'redirect-budget-run',
      maxSteps: 5,
      budgetOverride: { maxRedirects: 1 },
    })

    expect(fetches).toEqual(['https://example.com/page-1'])
    expect(result.toolCalls[1]?.result).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
    })
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        completionReason: 'budget-exhausted',
      }),
    )
    expect(result.status === 'failed' ? result.error : '').toContain('maxRedirects')
  })

  it('truncates the result and stops when maxContextBytes is exhausted', async () => {
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'echo-1', name: 'echo', arguments: { value: 'abcdefgh' } }],
        }
      },
    }
    const largeTool: ToolDefinition = {
      name: 'echo',
      description: 'Return a bounded test payload.',
      parameters: { type: 'object' },
      execute() {
        return { content: 'abcdefgh' }
      },
    }
    const result = await createRunLoop([largeTool], provider).run(
      createSession('context-budget'),
      'run',
      {
        runId: 'context-budget-run',
        maxSteps: 5,
        budgetOverride: { maxContextBytes: 4 },
      },
    )

    expect(requests).toBe(1)
    expect(result.toolCalls[0]?.result).toMatchObject({
      content: 'abcd',
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
      truncated: true,
    })
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        completionReason: 'budget-exhausted',
      }),
    )
    expect(result.status === 'failed' ? result.error : '').toContain('maxContextBytes')
  })

  it('clamps tool execution to maxWallTimeMs and reports budget-exhausted', async () => {
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'slow-1', name: 'slow-tool', arguments: {} }],
        }
      },
    }
    const slowTool: ToolDefinition = {
      name: 'slow-tool',
      description: 'Wait longer than the run wall budget.',
      parameters: { type: 'object' },
      async execute() {
        await new Promise((resolve) => setTimeout(resolve, 200))
        return { content: 'late' }
      },
    }
    const result = await createRunLoop([slowTool], provider).run(
      createSession('wall-budget'),
      'run',
      {
        runId: 'wall-budget-run',
        maxSteps: 5,
        budgetOverride: { maxWallTimeMs: 10 },
      },
    )

    expect(requests).toBe(1)
    expect(result.toolCalls[0]?.result).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
    })
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        completionReason: 'budget-exhausted',
      }),
    )
    expect(result.status === 'failed' ? result.error : '').toContain('maxWallTimeMs')
  })

  it('bounds parallel-safe read-only calls, serializes barriers, and preserves call order', async () => {
    let activeParallel = 0
    let maxActiveParallel = 0
    let activeSerial = 0
    let maxActiveSerial = 0
    let serialOverlapped = false

    const parallelTool = (name: string, delayMs: number): ToolDefinition => ({
      name,
      description: `Parallel read-only fixture ${name}.`,
      readOnly: true,
      parallelSafe: true,
      parameters: { type: 'object' },
      async execute() {
        activeParallel++
        maxActiveParallel = Math.max(maxActiveParallel, activeParallel)
        await new Promise((resolve) => setTimeout(resolve, delayMs))
        activeParallel--
        return { content: `done:${name}` }
      },
    })
    const serialTool: ToolDefinition = {
      name: 'serial-tool',
      description: 'Serial barrier fixture.',
      readOnly: true,
      parameters: { type: 'object' },
      async execute() {
        if (activeParallel > 0 || activeSerial > 0) serialOverlapped = true
        activeSerial++
        maxActiveSerial = Math.max(maxActiveSerial, activeSerial)
        await new Promise((resolve) => setTimeout(resolve, 10))
        activeSerial--
        return { content: 'done:serial' }
      },
    }
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'call-1', name: 'parallel-a', arguments: {} },
              { id: 'call-2', name: 'parallel-b', arguments: {} },
              { id: 'call-3', name: 'parallel-a', arguments: {} },
              { id: 'call-4', name: 'serial-tool', arguments: {} },
              { id: 'call-5', name: 'parallel-b', arguments: {} },
            ],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const registry = createToolRegistry()
    registry.register(parallelTool('parallel-a', 30))
    registry.register(parallelTool('parallel-b', 5))
    registry.register(serialTool)
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession('parallel-order')
    const result = await loop.run(session, 'parallel', {
      runId: 'parallel-order-run',
      budgetOverride: { maxParallelReadOnlyCalls: 2 },
    })

    expect(result.status).toBe('completed')
    expect(maxActiveParallel).toBeLessThanOrEqual(2)
    expect(maxActiveParallel).toBe(2)
    expect(maxActiveSerial).toBe(1)
    expect(serialOverlapped).toBe(false)
    const expectedIds = ['call-1', 'call-2', 'call-3', 'call-4', 'call-5']
    expect(result.toolCalls.map((record) => record.call.id)).toEqual(expectedIds)
    expect(
      session
        .messages()
        .filter((message) => message.role === 'tool')
        .map((message) => message.toolCallId),
    ).toEqual(expectedIds)
    expect(
      result.events
        ?.filter((event) => event.type === 'tool.completed')
        .map((event) => (event.payload as { callId?: string }).callId),
    ).toEqual(expectedIds)
  })

  it('serializes parallel-safe calls that target the same host', async () => {
    let sameHostActive = 0
    let maxSameHostActive = 0
    const tool: ToolDefinition = {
      name: 'parallel-fetch',
      description: 'Parallel read-only host fixture.',
      readOnly: true,
      parallelSafe: true,
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
      async execute(input) {
        const host = new URL(String(input.url)).host
        if (host === 'same.example') {
          sameHostActive++
          maxSameHostActive = Math.max(maxSameHostActive, sameHostActive)
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
        if (host === 'same.example') sameHostActive--
        return { content: `fetched:${String(input.url)}` }
      },
    }
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'same-1',
                name: 'parallel-fetch',
                arguments: { url: 'https://same.example/a' },
              },
              {
                id: 'same-2',
                name: 'parallel-fetch',
                arguments: { url: 'https://same.example/b' },
              },
              {
                id: 'other-1',
                name: 'parallel-fetch',
                arguments: { url: 'https://other.example/c' },
              },
            ],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const loop = createRunLoop([tool], provider)
    const result = await loop.run(createSession('same-host'), 'fetch', {
      runId: 'same-host-run',
      budgetOverride: { maxParallelReadOnlyCalls: 2 },
    })

    expect(result.status).toBe('completed')
    expect(maxSameHostActive).toBe(1)
  })

  it('does not share dedupe or budget state across runs using the same tool instance', async () => {
    const searches: string[] = []
    const tool = createSearchFixtureTool((query) => searches.push(query))
    let request = 0
    const provider: Provider = {
      async request() {
        request++
        if (request % 2 === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: `search-${request}`, name: 'websearch', arguments: { query: 'shared' } },
            ],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const loop = createRunLoop([tool], provider)

    const first = await loop.run(createSession('run-a'), 'search', {
      runId: 'run-a',
      budgetOverride: { maxSearches: 1 },
    })
    const second = await loop.run(createSession('run-b'), 'search', {
      runId: 'run-b',
      budgetOverride: { maxSearches: 1 },
    })

    expect(first.status).toBe('completed')
    expect(second.status).toBe('completed')
    expect(searches).toEqual(['shared', 'shared'])
  })
})

describe('bounded retrieval and partial finalization', () => {
  function createSearchFixtureTool(
    onSearch: (query: string) => void,
    padding = '',
  ): ToolDefinition {
    return {
      name: 'websearch',
      description: 'Search fixture with source metadata.',
      readOnly: true,
      parameters: { type: 'object' },
      execute(input, context) {
        const query = typeof input.query === 'string' ? input.query : ''
        if (context?.runState !== undefined) {
          const claim = context.runState.claimSearch(query)
          if (claim.status === 'duplicate') {
            return createDuplicateToolResult(claim)
          }
          if (claim.status === 'budget-exhausted') {
            return createBudgetExhaustedToolResult(claim)
          }
        }
        onSearch(query)
        const url = `https://evidence.example/${encodeURIComponent(query)}`
        const content = JSON.stringify({
          results: [{ title: `Result ${query}`, url }],
          ...(padding.length > 0 ? { padding } : {}),
        })
        const bytes = Buffer.byteLength(content, 'utf8')
        return {
          content,
          rawResultBytes: bytes,
          providerContextBytes: bytes,
          estimatedTokens: Math.ceil(bytes / 4),
          truncated: false,
          terminationReason: 'completed',
          artifactRefs: [],
          contentSummary: `Evidence for ${query}`,
          sources: [{ sourceId: `source:${query}`, title: `Result ${query}`, url }],
        }
      },
    }
  }

  function createFetchFixtureTool(onFetch: (url: string) => void): ToolDefinition {
    return {
      name: 'fetch_page',
      description: 'Fetch fixture that exposes a discovered link.',
      readOnly: true,
      parameters: { type: 'object' },
      execute(input) {
        const url = typeof input.url === 'string' ? input.url : ''
        onFetch(url)
        const content = JSON.stringify({
          finalUrl: url,
          links: [{ text: 'Next page', href: 'https://example.com/third' }],
        })
        const bytes = Buffer.byteLength(content, 'utf8')
        return {
          content,
          rawResultBytes: bytes,
          providerContextBytes: bytes,
          estimatedTokens: Math.ceil(bytes / 4),
          truncated: false,
          terminationReason: 'completed',
          artifactRefs: [],
          contentSummary: `Fetched ${url}`,
        }
      },
    }
  }

  function createRetrievalLoop(tools: readonly ToolDefinition[], provider: Provider) {
    const registry = createToolRegistry()
    for (const tool of tools) {
      registry.register(tool)
    }
    return createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
  }

  it('stops immediately when the provider answers from the first evidence result', async () => {
    let providerCalls = 0
    let searchCalls = 0
    const provider: Provider = {
      async request() {
        providerCalls++
        if (providerCalls === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'search-1', name: 'websearch', arguments: { query: 'alpha' } }],
          }
        }
        return { type: 'final', content: 'answered early' }
      },
    }
    const result = await createRetrievalLoop(
      [
        createSearchFixtureTool(() => {
          searchCalls++
        }),
      ],
      provider,
    ).run(createSession('early-finish'), 'search', {
      runId: 'early-finish-run',
      maxRetrievalRounds: 3,
    })

    expect(providerCalls).toBe(2)
    expect(searchCalls).toBe(1)
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('answered early')
    expect(result.partial).not.toBe(true)
  })

  it('allows a follow-up retrieval round only within maxRetrievalRounds', async () => {
    let providerCalls = 0
    let searchCalls = 0
    let fetchCalls = 0
    const toolCounts: number[] = []
    const provider: Provider = {
      async request(request) {
        providerCalls++
        toolCounts.push(request.tools.length)
        if (request.tools.length === 0) {
          return { type: 'final', content: 'bounded final answer' }
        }
        if (providerCalls === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'search-1', name: 'websearch', arguments: { query: 'first' } }],
          }
        }
        if (providerCalls === 2) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'fetch-1',
                name: 'fetch_page',
                arguments: { url: 'https://evidence.example/first' },
              },
            ],
          }
        }
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'search-2', name: 'websearch', arguments: { query: 'third' } }],
        }
      },
    }

    const result = await createRetrievalLoop(
      [
        createSearchFixtureTool(() => {
          searchCalls++
        }),
        createFetchFixtureTool(() => {
          fetchCalls++
        }),
      ],
      provider,
    ).run(createSession('bounded-rounds'), 'research', {
      runId: 'bounded-rounds-run',
      maxRetrievalRounds: 2,
      maxSteps: 10,
    })

    expect(providerCalls).toBe(4)
    expect(toolCounts).toEqual([expect.any(Number), expect.any(Number), expect.any(Number), 0])
    expect(searchCalls).toBe(1)
    expect(fetchCalls).toBe(1)
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('bounded final answer')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
  })

  it('attempts exactly one tool-free final synthesis after retrieval budget exhaustion', async () => {
    let providerCalls = 0
    const finalRequestToolCounts: number[] = []
    const finalRequests: LlmRequest[] = []
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          finalRequestToolCounts.push(0)
          finalRequests.push(request)
          return { type: 'final', content: 'best effort from available evidence' }
        }
        return {
          type: 'tool-calls',
          toolCalls: [
            {
              id: `search-${providerCalls}`,
              name: 'websearch',
              arguments: { query: `query-${providerCalls}` },
            },
          ],
        }
      },
    }

    const result = await createRetrievalLoop(
      [createSearchFixtureTool(() => undefined)],
      provider,
    ).run(createSession('budget-finalization'), 'search', {
      runId: 'budget-finalization-run',
      maxSteps: 10,
      budgetOverride: { maxSearches: 1, maxContextBytes: 5000, maxContextTokens: 10_000 },
    })

    expect(providerCalls).toBe(3)
    expect(finalRequestToolCounts).toEqual([0])
    expect(finalRequests).toHaveLength(1)
    expect(finalRequests[0]?.messages[0]).toMatchObject({
      role: 'system',
      content: expect.stringContaining('Do not call any tools'),
    })
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('best effort from available evidence')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
    expect(result.evidence).toEqual(
      expect.objectContaining({
        sources: expect.arrayContaining([
          expect.objectContaining({
            sourceId: 'source:query-1',
            url: 'https://evidence.example/query-1',
          }),
        ]),
        omitted: expect.objectContaining({
          toolCalls: expect.any(Number),
          segments: expect.any(Number),
          bytes: expect.any(Number),
        }),
      }),
    )
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'agent.completed',
          payload: expect.objectContaining({
            partial: true,
            completionReason: 'budget-exhausted',
          }),
        }),
      ]),
    )
  })

  it('starts tool-free finalization before the next provider step when context has less than 20 percent remaining', async () => {
    let providerCalls = 0
    const finalRequests: LlmRequest[] = []
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          finalRequests.push(request)
          return { type: 'final', content: 'context threshold final answer' }
        }
        return {
          type: 'tool-calls',
          toolCalls: [{ id: `extract-${providerCalls}`, name: 'extract_content', arguments: {} }],
        }
      },
    }
    const extractTool: ToolDefinition = {
      name: 'extract_content',
      description: 'Return a large extract result.',
      readOnly: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: 'x'.repeat(16_001),
          contentSummary: 'deterministic evidence summary',
          terminationReason: 'completed',
          artifactRefs: ['.artifacts/sha256/soft-context'],
          segmentRefs: ['snapshot:snap-context#segment=body-1'],
          sources: [
            {
              sourceId: 'source:context',
              title: 'Context source',
              url: 'https://evidence.example/context',
            },
          ],
        }
      },
    }

    const result = await createRetrievalLoop([extractTool], provider).run(
      createSession('soft-context-finalization'),
      'research',
      {
        runId: 'soft-context-finalization-run',
        maxSteps: 5,
        budgetOverride: {
          maxContextBytes: 20_000,
          maxContextTokens: 100_000,
          maxSearches: 10,
        },
      },
    )

    expect(providerCalls).toBe(2)
    expect(finalRequests).toHaveLength(1)
    expect(finalRequests[0]?.tools).toEqual([])
    const finalContent = JSON.stringify(finalRequests[0]?.messages ?? [])
    expect(finalContent).toContain('Question: research')
    expect(finalContent).toContain('deterministic evidence summary')
    expect(finalContent).toContain('https://evidence.example/context')
    expect(finalContent).toContain('.artifacts/sha256/soft-context')
    expect(finalContent).not.toContain('x'.repeat(200))
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('context threshold final answer')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
    expect(result.evidence?.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: 'source:context',
          url: 'https://evidence.example/context',
        }),
      ]),
    )
  })

  it('keeps the soft budget trigger when final synthesis fails', async () => {
    let providerCalls = 0
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          throw new ProviderRequestError('soft final synthesis unavailable', {
            code: 'server-error',
            retryable: false,
          })
        }
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'extract-1', name: 'extract_content', arguments: {} }],
        }
      },
    }
    const extractTool: ToolDefinition = {
      name: 'extract_content',
      description: 'Return a large extract result.',
      readOnly: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: 'y'.repeat(9_001),
          contentSummary: 'soft finalization evidence',
          terminationReason: 'completed',
          sources: [
            {
              sourceId: 'source:soft-failure',
              title: 'Soft failure source',
              url: 'https://evidence.example/soft-failure',
            },
          ],
        }
      },
    }

    const result = await createRetrievalLoop([extractTool], provider).run(
      createSession('soft-finalization-failure'),
      'research',
      {
        runId: 'soft-finalization-failure-run',
        maxSteps: 5,
        budgetOverride: {
          maxContextBytes: 10_000,
          maxContextTokens: 100_000,
          maxSearches: 10,
        },
      },
    )

    expect(providerCalls).toBe(2)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        completionReason: 'budget-exhausted',
        partial: true,
      }),
    )
    expect(result.status === 'failed' ? result.error : '').toContain('context budget')
    expect(result.status === 'failed' ? result.error : '').toContain(
      'soft final synthesis unavailable',
    )
    expect(result.evidence?.sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceId: 'source:soft-failure' })]),
    )
  })

  it('projects older large extract results to deterministic summaries and artifact refs', async () => {
    const rawMarker = `OLD-EXTRACT-RAW-MARKER-${'x'.repeat(6_000)}`
    const requests: LlmRequest[] = []
    let step = 0
    const provider: Provider = {
      async request(request) {
        requests.push({ ...request, messages: structuredClone(request.messages) })
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'extract-1', name: 'extract_content', arguments: {} }],
          }
        }
        if (step === 2) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'search-2', name: 'websearch', arguments: { query: 'followup' } }],
          }
        }
        return { type: 'final', content: 'projected extract answer' }
      },
    }
    const extractTool: ToolDefinition = {
      name: 'extract_content',
      description: 'Return a large extract result.',
      readOnly: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: rawMarker,
          contentSummary: 'Deterministic old extract summary',
          terminationReason: 'completed',
          artifactRefs: ['.artifacts/sha256/old-extract'],
          segmentRefs: ['snapshot:snap-old#segment=body-1'],
          sources: [
            {
              sourceId: 'source:old-extract',
              title: 'Old extract source',
              url: 'https://evidence.example/old-extract',
            },
          ],
        }
      },
    }
    const searchTool: ToolDefinition = {
      name: 'websearch',
      description: 'Return a fresh small search result.',
      readOnly: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: JSON.stringify({
            results: [{ title: 'Fresh result', url: 'https://evidence.example/fresh' }],
          }),
          contentSummary: 'Fresh search summary',
          terminationReason: 'completed',
        }
      },
    }
    const session = createSession('old-extract-projection')

    const result = await createRetrievalLoop([extractTool, searchTool], provider).run(
      session,
      'research',
      {
        runId: 'old-extract-projection-run',
        maxSteps: 6,
        budgetOverride: {
          maxContextBytes: 100_000,
          maxContextTokens: 100_000,
        },
      },
    )

    expect(result.status).toBe('completed')
    expect(requests).toHaveLength(3)
    const thirdRequest = JSON.stringify(requests[2]?.messages ?? [])
    expect(thirdRequest).toContain('Deterministic old extract summary')
    expect(thirdRequest).toContain('.artifacts/sha256/old-extract')
    expect(thirdRequest).toContain('snapshot:snap-old#segment=body-1')
    expect(thirdRequest).not.toContain('OLD-EXTRACT-RAW-MARKER')
    expect(JSON.stringify(session.messages())).toContain('OLD-EXTRACT-RAW-MARKER')
  })

  it('preserves budget error, evidence, and trigger when final synthesis fails', async () => {
    let providerCalls = 0
    const padding = 'projection-omission-padding-'.repeat(70)
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          throw new ProviderRequestError('final synthesis unavailable', {
            code: 'server-error',
            retryable: false,
          })
        }
        return {
          type: 'tool-calls',
          toolCalls: [
            {
              id: `search-${providerCalls}`,
              name: 'websearch',
              arguments: { query: `query-${providerCalls}` },
            },
          ],
        }
      },
    }

    const result = await createRetrievalLoop(
      [createSearchFixtureTool(() => undefined, padding)],
      provider,
    ).run(createSession('finalization-failure'), 'search', {
      runId: 'finalization-failure-run',
      maxSteps: 10,
      budgetOverride: { maxSearches: 1, maxContextBytes: 20_000, maxContextTokens: 20_000 },
    })

    expect(providerCalls).toBe(3)
    expect(result.status).toBe('failed')
    expect(result).not.toHaveProperty('answer')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
    expect(result.status === 'failed' ? result.error : '').toContain('maxSearches')
    expect(result.status === 'failed' ? result.error : '').toContain('final synthesis unavailable')
    expect(result.evidence).toEqual(
      expect.objectContaining({
        sources: expect.arrayContaining([expect.objectContaining({ sourceId: 'source:query-1' })]),
        omitted: expect.objectContaining({
          bytes: expect.any(Number),
        }),
      }),
    )
  })

  it('compresses finalization evidence and retries once with a shorter summary after an oversized request', async () => {
    const payloadMarker = 'FULL-TOOL-PAYLOAD-MARKER'
    const finalRequests: LlmRequest[] = []
    let providerCalls = 0
    const searchTool: ToolDefinition = {
      name: 'websearch',
      description: 'Search fixture with recoverable evidence.',
      readOnly: true,
      parameters: { type: 'object' },
      execute(input, context) {
        const query = typeof input.query === 'string' ? input.query : ''
        if (context?.runState !== undefined) {
          const claim = context.runState.claimSearch(query)
          if (claim.status === 'duplicate') return createDuplicateToolResult(claim)
          if (claim.status === 'budget-exhausted') return createBudgetExhaustedToolResult(claim)
        }
        const sources = Array.from({ length: 8 }, (_, index) => ({
          title: `Source ${index} ${'long title '.repeat(8)}`,
          url: `https://evidence.example/${query}/${index}/${'u'.repeat(40)}`,
        }))
        const content = JSON.stringify({
          results: sources,
          recoveryRef: `snapshot:snap-${query}#segment=body-1`,
          padding: `${payloadMarker}${'x'.repeat(4_000)}`,
        })
        const bytes = Buffer.byteLength(content, 'utf8')
        return {
          content,
          rawResultBytes: bytes,
          providerContextBytes: bytes,
          estimatedTokens: Math.ceil(bytes / 4),
          truncated: false,
          terminationReason: 'completed',
          artifactRefs: ['.artifacts/sha256/evidence-artifact'],
          segmentRefs: [`snapshot:snap-${query}#segment=body-1`],
          contentSummary: `Summary for ${query} ${'detail '.repeat(100)}`,
          sources: sources.slice(0, 2).map((source, index) => ({
            sourceId: `source:${query}:${index}`,
            title: source.title,
            url: source.url,
          })),
        }
      },
    }
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length > 0) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: `search-${providerCalls}`,
                name: 'websearch',
                arguments: { query: `query-${providerCalls}` },
              },
            ],
          }
        }
        finalRequests.push(request)
        if (finalRequests.length === 1) {
          throw new ProviderRequestError('request too large for context window', {
            code: 'invalid-request',
            httpStatus: 400,
            retryable: false,
          })
        }
        return { type: 'final', content: 'short final synthesis' }
      },
    }

    const result = await createRetrievalLoop([searchTool], provider).run(
      createSession('compressed-finalization'),
      'research question',
      {
        runId: 'compressed-finalization-run',
        maxSteps: 10,
        budgetOverride: { maxSearches: 1, maxContextBytes: 20_000, maxContextTokens: 50_000 },
      },
    )

    expect(providerCalls).toBe(4)
    expect(finalRequests).toHaveLength(2)
    expect(finalRequests.every((request) => request.tools.length === 0)).toBe(true)
    const firstSummary = JSON.stringify(finalRequests[0]?.messages ?? [])
    const secondSummary = JSON.stringify(finalRequests[1]?.messages ?? [])
    expect(firstSummary).toContain('Question: research question')
    expect(firstSummary).toContain('Recent progress:')
    expect(firstSummary).toContain('Sources:')
    expect(firstSummary).toContain('https://evidence.example/')
    expect(firstSummary).toContain('Recovery:')
    expect(firstSummary).toContain('.artifacts/sha256/evidence-artifact')
    expect(firstSummary).toContain('Uncertainty:')
    expect(firstSummary).not.toContain(payloadMarker)
    expect(secondSummary).toContain('Question: research question')
    expect(Buffer.byteLength(secondSummary, 'utf8')).toBeLessThan(
      Buffer.byteLength(firstSummary, 'utf8') * 0.75,
    )
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('short final synthesis')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
  })

  it('falls back to compressed finalization when a normal request is rejected as oversized', async () => {
    const finalRequests: LlmRequest[] = []
    let providerCalls = 0
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          finalRequests.push(request)
          return { type: 'final', content: 'answer after oversized request fallback' }
        }
        if (providerCalls === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'search-1', name: 'websearch', arguments: { query: 'alpha' } }],
          }
        }
        throw new ProviderRequestError('context window exceeded', {
          code: 'invalid-request',
          httpStatus: 400,
          retryable: false,
        })
      },
    }

    const result = await createRetrievalLoop(
      [createSearchFixtureTool(() => undefined)],
      provider,
    ).run(createSession('http-400-finalization'), 'research', {
      runId: 'http-400-finalization-run',
      maxSteps: 10,
    })

    expect(providerCalls).toBe(3)
    expect(finalRequests).toHaveLength(1)
    expect(finalRequests[0]?.tools).toEqual([])
    expect(finalRequests[0]?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'user',
          content: expect.stringContaining('Question: research'),
        }),
      ]),
    )
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('answer after oversized request fallback')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
  })

  it('does not repeat final synthesis through normal provider retries', async () => {
    let finalRequests = 0
    let providerCalls = 0
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length > 0) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: `search-${providerCalls}`,
                name: 'websearch',
                arguments: { query: `query-${providerCalls}` },
              },
            ],
          }
        }
        finalRequests++
        throw new ProviderRequestError('final backend unavailable', {
          code: 'server-error',
          retryable: true,
        })
      },
    }

    const result = await createRetrievalLoop(
      [createSearchFixtureTool(() => undefined)],
      provider,
    ).run(createSession('single-final-synthesis-attempt'), 'research', {
      runId: 'single-final-synthesis-attempt-run',
      maxSteps: 10,
      providerRetry: { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0, jitter: 'none' },
      budgetOverride: { maxSearches: 1 },
    })

    expect(providerCalls).toBe(3)
    expect(finalRequests).toBe(1)
    expect(result.status).toBe('failed')
    expect(result.partial).toBe(true)
  })

  it('uses compressed finalization after context budget exhaustion with usable evidence', async () => {
    const finalRequests: LlmRequest[] = []
    let providerCalls = 0
    const tool: ToolDefinition = {
      name: 'websearch',
      description: 'Search fixture.',
      readOnly: true,
      parameters: { type: 'object' },
      execute(input, context) {
        const query = typeof input.query === 'string' ? input.query : ''
        if (context?.runState !== undefined) {
          const claim = context.runState.claimSearch(query)
          if (claim.status === 'duplicate') return createDuplicateToolResult(claim)
          if (claim.status === 'budget-exhausted') return createBudgetExhaustedToolResult(claim)
        }
        return { content: 'evidence '.repeat(10) }
      },
    }
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          finalRequests.push(request)
          return { type: 'final', content: 'context final answer' }
        }
        return {
          type: 'tool-calls',
          toolCalls: [
            {
              id: `search-${providerCalls}`,
              name: 'websearch',
              arguments: { query: `query-${providerCalls}` },
            },
          ],
        }
      },
    }

    const result = await createRetrievalLoop([tool], provider).run(
      createSession('context-budget-finalization'),
      'research',
      {
        runId: 'context-budget-finalization-run',
        maxSteps: 10,
        budgetOverride: {
          maxSearches: 10,
          maxContextBytes: 120,
          maxContextTokens: 10_000,
        },
      },
    )

    expect(finalRequests).toHaveLength(1)
    expect(finalRequests[0]?.tools).toEqual([])
    expect(finalRequests[0]?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'user',
          content: expect.stringContaining('Question: research'),
        }),
      ]),
    )
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('context final answer')
    expect(result.partial).toBe(true)
    expect(result.completionReason).toBe('budget-exhausted')
  })

  it('does not spend retrieval rounds on parse or extract operations on existing snapshots', async () => {
    let providerCalls = 0
    let extractCalls = 0
    const extractTool: ToolDefinition = {
      name: 'extract_content',
      description: 'Extract from an existing snapshot.',
      readOnly: true,
      parameters: { type: 'object' },
      execute() {
        extractCalls++
        return { content: JSON.stringify({ matched: true, text: 'snapshot evidence' }) }
      },
    }
    const provider: Provider = {
      async request(request) {
        providerCalls++
        if (request.tools.length === 0) {
          return { type: 'final', content: 'unexpected tool-free finalization' }
        }
        if (providerCalls === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'search-1', name: 'websearch', arguments: { query: 'alpha' } }],
          }
        }
        if (providerCalls === 2) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'fetch-1',
                name: 'fetch_page',
                arguments: { url: 'https://evidence.example/alpha' },
              },
            ],
          }
        }
        if (providerCalls === 3) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'extract-1',
                name: 'extract_content',
                arguments: { snapshotId: 'snap-1', selector: 'body' },
              },
            ],
          }
        }
        return { type: 'final', content: 'done after extraction' }
      },
    }

    const result = await createRetrievalLoop(
      [
        createSearchFixtureTool(() => undefined),
        createFetchFixtureTool(() => undefined),
        extractTool,
      ],
      provider,
    ).run(createSession('extract-round'), 'research', {
      runId: 'extract-round-run',
      maxRetrievalRounds: 2,
      maxSteps: 10,
    })

    expect(providerCalls).toBe(4)
    expect(extractCalls).toBe(1)
    expect(result.status).toBe('completed')
    expect(result.answer).toBe('done after extraction')
    expect(result.partial).not.toBe(true)
  })
})

describe('task 14 mixed read-only parallelism and evidence identity', () => {
  it('runs websearch alongside fetch_page while serializing same-host fetches', async () => {
    let active = 0
    let maxActive = 0
    let sameHostActive = 0
    let maxSameHostActive = 0
    const websearch: ToolDefinition = {
      name: 'websearch',
      description: 'Search fixture.',
      readOnly: true,
      parallelSafe: true,
      parameters: { type: 'object' },
      async execute() {
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 25))
        active--
        return { content: 'search result' }
      },
    }
    const fetchPage: ToolDefinition = {
      name: 'fetch_page',
      description: 'Fetch fixture.',
      readOnly: true,
      parallelSafe: true,
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
      async execute(input) {
        const host = new URL(String(input.url)).host
        active++
        maxActive = Math.max(maxActive, active)
        if (host === 'same.example') {
          sameHostActive++
          maxSameHostActive = Math.max(maxSameHostActive, sameHostActive)
        }
        await new Promise((resolve) => setTimeout(resolve, host === 'same.example' ? 20 : 5))
        if (host === 'same.example') {
          sameHostActive--
        }
        active--
        return { content: `fetched:${String(input.url)}` }
      },
    }
    const provider: Provider = {
      async request() {
        if (providerCalls++ === 0) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'search-1', name: 'websearch', arguments: { query: 'topic' } },
              {
                id: 'fetch-same-1',
                name: 'fetch_page',
                arguments: { url: 'https://same.example/a' },
              },
              {
                id: 'fetch-same-2',
                name: 'fetch_page',
                arguments: { url: 'https://same.example/b' },
              },
              {
                id: 'fetch-other',
                name: 'fetch_page',
                arguments: { url: 'https://other.example/c' },
              },
            ],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    let providerCalls = 0

    const result = await createRunLoop([websearch, fetchPage], provider).run(
      createSession('mixed-parallel'),
      'research',
      {
        runId: 'mixed-parallel-run',
        budgetOverride: { maxParallelReadOnlyCalls: 2 },
      },
    )

    expect(result.status).toBe('completed')
    expect(maxActive).toBe(2)
    expect(maxSameHostActive).toBe(1)
    expect(result.toolCalls.map((record) => record.call.id)).toEqual([
      'search-1',
      'fetch-same-1',
      'fetch-same-2',
      'fetch-other',
    ])
  })

  it('uses ToolResult.contentDigest when a fetch payload omits it', async () => {
    const digest = `sha256:${'e'.repeat(64)}`
    const url = 'https://fallback.example/article'
    const fetchPage: ToolDefinition = {
      name: 'fetch_page',
      description: 'Fetch fixture with result metadata digest.',
      readOnly: true,
      parallelSafe: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: JSON.stringify({ finalUrl: url, title: 'Fallback page' }),
          contentDigest: digest,
        }
      },
    }
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'fetch-1', name: 'fetch_page', arguments: { url } }],
          }
        }
        return { type: 'final', content: 'digest evidence' }
      },
    }

    const result = await createRunLoop([fetchPage], provider).run(
      createSession('digest-fallback'),
      'fetch',
      { runId: 'digest-fallback-run' },
    )

    expect(result.evidence?.sources).toEqual([
      expect.objectContaining({
        url,
        finalUrl: url,
        canonicalUrl: url,
        contentDigest: digest,
      }),
    ])
  })

  it('merges search and fetch evidence across canonical, final, URL, and digest identity', async () => {
    const digest = `sha256:${'c'.repeat(64)}`
    const searchUrl = 'https://EXAMPLE.com:443/article?utm_source=news'
    const finalUrl = 'https://example.com/article'
    const websearch: ToolDefinition = {
      name: 'websearch',
      description: 'Search fixture with structured source metadata.',
      readOnly: true,
      parallelSafe: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: JSON.stringify({
            provider: 'fixture',
            query: 'alpha',
            results: [{ title: 'Search article', url: searchUrl }],
          }),
          sources: [
            {
              sourceId: 'search:article',
              title: 'Search article',
              url: searchUrl,
              publishedAt: '2026-12-01T00:00:00.000Z',
            },
          ],
        }
      },
    }
    const fetchPage: ToolDefinition = {
      name: 'fetch_page',
      description: 'Fetch fixture with unified identity fields.',
      readOnly: true,
      parallelSafe: true,
      parameters: { type: 'object' },
      execute() {
        return {
          content: JSON.stringify({
            finalUrl,
            title: 'Fetched article',
            contentDigest: digest,
            redirects: ['https://short.example/x', finalUrl],
          }),
        }
      },
    }
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'search-1', name: 'websearch', arguments: { query: 'alpha' } },
              { id: 'fetch-1', name: 'fetch_page', arguments: { url: searchUrl } },
            ],
          }
        }
        return { type: 'final', content: 'merged evidence' }
      },
    }

    const result = await createRunLoop([websearch, fetchPage], provider).run(
      createSession('source-merge'),
      'research',
      { runId: 'source-merge-run' },
    )

    expect(result.evidence?.sources).toHaveLength(1)
    expect(result.evidence?.sources[0]).toMatchObject({
      sourceId: 'search:article',
      title: 'Search article',
      finalUrl,
      canonicalUrl: finalUrl,
      redirectChain: ['https://short.example/x', finalUrl],
      contentDigest: digest,
      domain: 'example.com',
      publishedAt: '2026-12-01T00:00:00.000Z',
    })
  })
})
