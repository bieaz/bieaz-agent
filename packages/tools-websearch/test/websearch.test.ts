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

  it('sends optional Tavily parameters only when provided', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ results: [] }), {
          headers: { 'content-type': 'application/json' },
        }),
    )
    const client = new TavilyClient({ apiKey: 'test-key', fetchImpl })

    await client.search({ query: 'default query', maxResults: 2 })
    await client.search({
      query: 'news query',
      maxResults: 3,
      searchDepth: 'advanced',
      topic: 'news',
      timeRange: 'week',
    })

    const defaultBody = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as Record<
      string,
      unknown
    >
    const enrichedBody = JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body)) as Record<
      string,
      unknown
    >
    expect(defaultBody).toEqual({ query: 'default query', max_results: 2 })
    expect(defaultBody).not.toHaveProperty('include_answer')
    expect(enrichedBody).toEqual({
      query: 'news query',
      max_results: 3,
      search_depth: 'advanced',
      topic: 'news',
      time_range: 'week',
    })
  })

  it('aborts DuckDuckGo requests when the configured timeout expires', async () => {
    let observedSignal: AbortSignal | undefined
    const fetchImpl = vi.fn((_input: URL | RequestInfo, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(
          () => resolve(new Response('{}', { headers: { 'content-type': 'application/json' } })),
          50,
        )
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(new DOMException('aborted', 'AbortError'))
          },
          { once: true },
        )
      })
    })
    const client = new DuckDuckGoClient({ fetchImpl, timeoutMs: 5 })

    await expect(client.search({ query: 'slow' })).rejects.toThrow(/timed out|abort/i)
    expect(observedSignal?.aborted).toBe(true)
  })

  it('passes an external abort signal through DuckDuckGo requests', async () => {
    const controller = new AbortController()
    let observedSignal: AbortSignal | undefined
    const fetchImpl = vi.fn((_input: URL | RequestInfo, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('aborted', 'AbortError')),
          { once: true },
        )
      })
    })
    const client = new DuckDuckGoClient({ fetchImpl })

    const pending = client.search({ query: 'cancel', signal: controller.signal })
    controller.abort()

    await expect(pending).rejects.toThrow(/abort|cancel/i)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(observedSignal?.aborted).toBe(true)
  })

  it('aborts Tavily requests when the configured timeout expires', async () => {
    let observedSignal: AbortSignal | undefined
    const fetchImpl = vi.fn((_input: URL | RequestInfo, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            resolve(
              new Response(JSON.stringify({ results: [] }), {
                headers: { 'content-type': 'application/json' },
              }),
            ),
          50,
        )
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(new DOMException('aborted', 'AbortError'))
          },
          { once: true },
        )
      })
    })
    const client = new TavilyClient({ apiKey: 'test-key', fetchImpl, timeoutMs: 5 })

    await expect(client.search({ query: 'slow' })).rejects.toThrow(/timed out|abort/i)
    expect(observedSignal?.aborted).toBe(true)
  })
})

describe('websearch tool', () => {
  it('propagates structured search diagnostics into the tool result', async () => {
    const output = {
      provider: 'multi',
      query: 'example',
      results: [{ title: 'Example', url: 'https://example.com/' }],
      failures: ['backend down'],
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

    const payload = JSON.parse(result.content) as Record<string, unknown>
    expect(result).toMatchObject({
      diagnostics: expect.objectContaining({
        ...output.diagnostics,
        failures: ['backend down'],
      }),
      terminationReason: 'completed',
    })
    expect(payload).not.toHaveProperty('diagnostics')
    expect(payload).not.toHaveProperty('failures')
    expect(payload).toMatchObject({
      provider: 'multi',
      query: 'example',
      results: [{ title: 'Example', url: 'https://example.com/' }],
      recovery: { truncated: false },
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

describe('websearch payload budgets and source identity', () => {
  const digestPattern = /^sha256:[0-9a-f]{64}$/

  function sampleResult(index: number, snippet: string) {
    return {
      title: `Result ${index}`,
      url: `https://${index}.example/article`,
      snippet,
      provider: 'fake',
      rank: index,
    }
  }

  function artifactStore() {
    const stored: string[] = []
    return {
      stored,
      store: {
        async put(content: string) {
          stored.push(content)
          return {
            ref: `.artifacts/test/${stored.length}.txt`,
            bytes: Buffer.byteLength(content, 'utf8'),
            estimatedTokens: Math.ceil(Buffer.byteLength(content, 'utf8') / 4),
            status: 'created' as const,
            dedupeReason: 'new-content' as const,
          }
        },
        async get(ref: string) {
          const index = Number(ref.match(/(\d+)\.txt$/u)?.[1] ?? 1) - 1
          return stored[index] ?? ''
        },
      },
    }
  }

  it('declares read-only parallel-safe metadata and returns unified source identity', async () => {
    const output = {
      provider: 'fake',
      query: 'node',
      results: [
        {
          ...sampleResult(1, '  short\n snippet  '),
          finalUrl: 'https://1.example/article',
          canonicalUrl: 'https://1.example/article',
          redirectChain: ['https://short.example/1'],
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    }
    const tool = createWebSearchTool({ search: async () => output })

    const result = await tool.execute({ query: 'node', maxResults: 5 })

    expect(tool.readOnly).toBe(true)
    expect(tool.parallelSafe).toBe(true)
    expect(result.providerContextBytes).toBeLessThanOrEqual(6_144)
    expect(result.diagnostics).toEqual(
      expect.objectContaining({
        snippetTruncated: false,
        resultsTruncated: false,
        recall: expect.objectContaining({ stage: 'search' }),
      }),
    )
    expect(result.sources?.[0]).toEqual(
      expect.objectContaining({
        sourceId: expect.any(String),
        canonicalUrl: 'https://1.example/article',
        finalUrl: 'https://1.example/article',
        redirectChain: ['https://short.example/1'],
        contentDigest: expect.stringMatching(digestPattern),
        domain: '1.example',
        updatedAt: '2026-12-16T00:00:00.000Z',
      }),
    )
    expect(result.sources?.[0]).not.toHaveProperty('publishedAt')
    expect(result.sources?.[0]?.snippet).toBe('short snippet')
  })

  it('applies profile payload budgets and forwards matching search timeouts', async () => {
    const output = {
      provider: 'fake',
      query: 'profile',
      results: [1, 2, 3, 4, 5].map((index) => sampleResult(index, 'x'.repeat(800))),
    }
    const calls: Array<{ query: string; timeoutMs?: number }> = []
    const tool = createWebSearchTool({
      search: async (input) => {
        calls.push({
          query: input.query,
          ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
        })
        return output
      },
    })
    const balancedState = createToolRunState(resolveRunBudget('balanced'))
    const highRecallState = createToolRunState(resolveRunBudget('high-recall'))
    const context = (runState: typeof balancedState) => ({
      signal: new AbortController().signal,
      timeoutMs: 30_000,
      runState,
    })

    const balanced = await tool.execute({ query: 'profile', maxResults: 5 }, context(balancedState))
    const highRecall = await tool.execute(
      { query: 'profile', maxResults: 5 },
      context(highRecallState),
    )

    expect(balanced.providerContextBytes).toBeLessThanOrEqual(4_096)
    expect(highRecall.providerContextBytes).toBeLessThanOrEqual(8_192)
    expect(highRecall.providerContextBytes).toBeGreaterThan(balanced.providerContextBytes)
    expect(calls).toEqual([
      expect.objectContaining({ query: 'profile', timeoutMs: 15_000 }),
      expect.objectContaining({ query: 'profile', timeoutMs: 20_000 }),
    ])
  })

  it('defaults maxResults to 8, caps it at 10, and forwards the tool abort signal', async () => {
    const calls: Array<{ maxResults: number | undefined; signal: AbortSignal | undefined }> = []
    const tool = createWebSearchTool({
      search: async (input) => {
        calls.push({ maxResults: input.maxResults, signal: input.signal })
        return { provider: 'fake', query: input.query, results: [] }
      },
    })
    const controller = new AbortController()
    const context = { signal: controller.signal, timeoutMs: 30_000 }

    await tool.execute({ query: 'default count' }, context)
    await tool.execute({ query: 'capped count', maxResults: 99 }, context)

    expect(calls).toEqual([
      { maxResults: 8, signal: controller.signal },
      { maxResults: 10, signal: controller.signal },
    ])
  })

  it('truncates snippets at a UTF-8 boundary without changing URLs or titles', async () => {
    const output = {
      provider: 'fake',
      query: '中文',
      results: [sampleResult(1, '中文内容ABC')],
    }
    const tool = createWebSearchTool(
      { search: async () => output },
      { maxSnippetBytes: 10, maxResultBytes: 2_000 },
    )

    const result = await tool.execute({ query: '中文', maxResults: 1 })
    const parsed = JSON.parse(result.content) as {
      results: Array<{ title: string; url: string; snippet: string }>
    }
    const transferred = parsed.results[0]

    expect(transferred?.title).toBe('Result 1')
    expect(transferred?.url).toBe('https://1.example/article')
    expect(Buffer.byteLength(transferred?.snippet ?? '', 'utf8')).toBeLessThanOrEqual(10)
    expect(transferred?.snippet).not.toContain('\uFFFD')
    expect(result.diagnostics).toEqual(
      expect.objectContaining({
        snippetTruncated: true,
        resultsTruncated: false,
      }),
    )
    expect(result.rawResultBytes).toBe(Buffer.byteLength(JSON.stringify(output, null, 2), 'utf8'))
    expect(result.providerContextBytes).toBe(Buffer.byteLength(result.content, 'utf8'))
    expect(result.truncated).toBe(true)
    expect(result.terminationReason).toBe('size-limit')
  })

  it('bounds total result bytes, records dropped recall, and stores the full result artifact', async () => {
    const output = {
      provider: 'fake',
      query: 'large',
      results: [1, 2, 3, 4, 5].map((index) =>
        sampleResult(index, `中文snippet-${index}-`.repeat(30)),
      ),
    }
    const artifacts = artifactStore()
    const tool = createWebSearchTool(
      { search: async () => output },
      { maxSnippetBytes: 60, maxResultBytes: 500 },
    )
    const context = {
      signal: new AbortController().signal,
      timeoutMs: 5_000,
      artifactStore: artifacts.store,
    }

    const result = await tool.execute({ query: 'large', maxResults: 5 }, context)
    const parsed = JSON.parse(result.content) as {
      results: Array<{ snippet?: string }>
      recovery: Record<string, unknown>
    }

    expect(result.providerContextBytes).toBeLessThanOrEqual(500)
    expect(Buffer.byteLength(result.content, 'utf8')).toBeLessThanOrEqual(500)
    expect(parsed).not.toHaveProperty('diagnostics')
    expect(parsed.recovery).toMatchObject({
      truncated: true,
      snippetTruncated: true,
      artifactRef: '.artifacts/test/1.txt',
      droppedResults: output.results.length - parsed.results.length,
    })
    expect(parsed.results.length).toBeGreaterThan(0)
    expect(parsed.results.length).toBeLessThan(output.results.length)
    expect(result.diagnostics).toEqual(
      expect.objectContaining({
        snippetTruncated: true,
        resultsTruncated: true,
        recall: expect.objectContaining({
          stage: 'search',
          droppedReasons: expect.objectContaining({
            'result-budget': output.results.length - parsed.results.length,
          }),
        }),
        resultEnvelope: expect.objectContaining({
          artifact: expect.objectContaining({
            status: 'created',
            ref: '.artifacts/test/1.txt',
          }),
        }),
      }),
    )
    expect(result.artifactRefs).toEqual(['.artifacts/test/1.txt'])
    expect(artifacts.stored).toHaveLength(1)
    expect(JSON.parse(artifacts.stored[0] ?? '{}')).toEqual(output)
    expect(result.sources?.length).toBe(parsed.results.length)
  })

  it('degrades structurally when a truncated result has no artifact store', async () => {
    const output = {
      provider: 'fake',
      query: 'large',
      results: [1, 2, 3].map((index) => sampleResult(index, 'x'.repeat(400))),
    }
    const tool = createWebSearchTool(
      { search: async () => output },
      { maxSnippetBytes: 80, maxResultBytes: 500 },
    )

    const result = await tool.execute({ query: 'large', maxResults: 3 })

    expect(result.isError).not.toBe(true)
    expect(result.providerContextBytes).toBeLessThanOrEqual(500)
    expect(result.truncated).toBe(true)
    expect(result.diagnostics).toEqual(
      expect.objectContaining({
        snippetTruncated: true,
        resultsTruncated: true,
        resultEnvelope: expect.objectContaining({
          artifact: expect.objectContaining({ status: 'unavailable' }),
        }),
      }),
    )
  })
})
