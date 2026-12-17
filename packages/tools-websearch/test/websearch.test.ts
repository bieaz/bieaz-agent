import { describe, expect, it, vi } from 'vitest'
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
