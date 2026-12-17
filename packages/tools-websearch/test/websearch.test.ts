import { describe, expect, it, vi } from 'vitest'
import { createToolRunState, resolveRunBudget } from '@crawler-agent/core/index.js'
import { DuckDuckGoClient, TavilyClient, createWebSearchTool } from '../src/index.js'

describe('web search clients', () => {
  it('parses DuckDuckGo topics', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          Heading: 'Node.js',
          AbstractURL: 'https://example.com/node',
          AbstractText: 'Node.js runtime',
          RelatedTopics: [{ FirstURL: 'https://example.com/docs', Text: 'Docs - official docs' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    )
    const client = new DuckDuckGoClient({ fetchImpl })
    const result = await client.search({ query: 'Node.js' })
    expect(result.provider).toBe('duckduckgo')
    expect(result.results).toHaveLength(2)
    expect(result.results[1]?.url).toBe('https://example.com/docs')
  })

  it('calls Tavily with authorization header', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [{ title: 'Example', url: 'https://example.com', content: 'snippet' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    )
    const client = new TavilyClient({ apiKey: 'test-key', fetchImpl })
    const result = await client.search({ query: 'example' })
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: 'Bearer test-key',
    })
    expect(result.results[0]?.snippet).toBe('snippet')
  })
})

describe('websearch tool', () => {
  it('propagates structured search diagnostics into the tool result', async () => {
    const output = {
      provider: 'multi',
      query: 'example',
      results: [{ title: 'Example', url: 'https://example.com/' }],
      diagnostics: {
        backends: [
          {
            backendAttemptId: 'attempt-1',
            name: 'example',
            status: 'succeeded' as const,
            durationMs: 3,
            resultCount: 1,
            sourceIds: ['source-1'],
          },
        ],
        recall: {
          stage: 'search' as const,
          discoveredCount: 1,
          retainedCount: 1,
          droppedReasons: {},
          recall: 1,
        },
      },
    }
    const tool = createWebSearchTool({ search: async () => output })

    const result = await tool.execute({ query: 'example' })

    expect(result).toMatchObject({
      content: expect.stringContaining('"diagnostics"'),
      diagnostics: output.diagnostics,
      terminationReason: 'completed',
    })
  })

  it('rejects blank query without calling the client', async () => {
    const client = { search: vi.fn() }
    const tool = createWebSearchTool(client)
    const result = await tool.execute({ query: '  ' })
    expect(result.isError).toBe(true)
    expect(client.search).not.toHaveBeenCalled()
  })
})

describe('websearch run-scoped dedupe and budgets', () => {
  it('skips exact and near duplicate queries without calling the client again', async () => {
    const client = {
      search: vi.fn(async (input: { query: string }) => ({
        provider: 'fake',
        query: input.query,
        results: [{ title: input.query, url: 'https://example.com/result' }],
      })),
    }
    const tool = createWebSearchTool(client)
    const runState = createToolRunState(resolveRunBudget({ profile: 'balanced', maxSearches: 4 }))
    const context = {
      signal: new AbortController().signal,
      timeoutMs: 5000,
      runState,
    }

    const first = await tool.execute({ query: 'Node.js fetch' }, context)
    const exact = await tool.execute({ query: '  node.js   FETCH ' }, context)
    const near = await tool.execute({ query: 'node.js/fetch' }, context)

    expect(first.duplicate).toBeUndefined()
    expect(exact).toMatchObject({
      duplicate: 'exact',
      duplicateOf: expect.any(String),
      duplicateSimilarity: 1,
    })
    expect(near).toMatchObject({
      duplicate: 'near',
      duplicateOf: expect.any(String),
      duplicateSimilarity: expect.any(Number),
    })
    expect(exact.content).not.toContain('https://example.com/result')
    expect(near.content).not.toContain('https://example.com/result')
    expect(client.search).toHaveBeenCalledTimes(1)
  })

  it('returns structured budget-exhausted without calling the client', async () => {
    const client = {
      search: vi.fn(async (input: { query: string }) => ({
        provider: 'fake',
        query: input.query,
        results: [],
      })),
    }
    const tool = createWebSearchTool(client)
    const runState = createToolRunState(resolveRunBudget({ profile: 'balanced', maxSearches: 1 }))
    const context = {
      signal: new AbortController().signal,
      timeoutMs: 5000,
      runState,
    }

    await tool.execute({ query: 'first' }, context)
    const exhausted = await tool.execute({ query: 'second' }, context)

    expect(exhausted).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
      diagnostics: {
        budgetExhausted: {
          resource: 'maxSearches',
          limit: 1,
          used: 1,
        },
      },
    })
    expect(client.search).toHaveBeenCalledTimes(1)
  })
})
