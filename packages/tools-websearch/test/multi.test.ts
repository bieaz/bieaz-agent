import { describe, expect, it } from 'vitest'
import { MultiWebSearchClient } from '../src/index.js'
import type { WebSearchClient, WebSearchResultItem } from '../src/index.js'

function result(url: string, title = url): WebSearchResultItem {
  return { title, url, snippet: `snippet ${url}` }
}

function backend(name: string, results: WebSearchResultItem[], delayMs = 0): WebSearchClient {
  return {
    async search(input) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
      return { provider: name, query: input.query, results }
    },
  }
}

function failingBackend(name: string, error: string): WebSearchClient {
  return {
    async search() {
      throw new Error(error)
    },
  }
}

describe('multi websearch client', () => {
  it('merges backends in order and deduplicates canonical URLs', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'a',
          client: backend('a', [result('https://example.com/a'), result('https://example.com/b')]),
        },
        {
          name: 'b',
          client: backend('b', [result('https://example.com/b'), result('https://example.com/c')]),
        },
      ],
      strategy: 'order',
      maxResults: 3,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c',
    ])
    expect(output.results.map((item) => item.provider)).toEqual(['a', 'a', 'b'])
  })

  it('interleaves results across backends', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'a',
          client: backend('a', [result('https://example.com/a'), result('https://example.com/c')]),
        },
        { name: 'b', client: backend('b', [result('https://example.com/b')]) },
      ],
      strategy: 'interleave',
      maxResults: 3,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c',
    ])
  })

  it('allocates weighted slots by backend weight', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'a',
          weight: 3,
          client: backend('a', [
            result('https://example.com/a1'),
            result('https://example.com/a2'),
            result('https://example.com/a3'),
          ]),
        },
        { name: 'b', weight: 1, client: backend('b', [result('https://example.com/b1')]) },
      ],
      strategy: 'weighted',
      maxResults: 4,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual([
      'https://example.com/a1',
      'https://example.com/a2',
      'https://example.com/a3',
      'https://example.com/b1',
    ])
  })

  it('applies reciprocal rank fusion and merges duplicate URLs', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'a',
          client: backend('a', [result('https://example.com/a'), result('https://example.com/b')]),
        },
        {
          name: 'b',
          client: backend('b', [result('https://example.com/a'), result('https://example.com/c')]),
        },
      ],
      strategy: 'rrf',
      maxResults: 3,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c',
    ])
    expect(output.results[0]?.score).toBeGreaterThan(0)
    expect(output.results.map((item) => item.rank)).toEqual([1, 2, 3])
  })

  it('ignores failed backends and returns successful results', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'broken', client: failingBackend('broken', 'network down') },
        { name: 'ok', client: backend('ok', [result('https://example.com/ok')]) },
      ],
      strategy: 'order',
      failurePolicy: 'ignore',
      maxResults: 2,
    })

    const output = await client.search({ query: 'example' })

    expect(output.failures).toBeUndefined()
    expect(output.results.map((item) => item.url)).toEqual(['https://example.com/ok'])
  })

  it('degrades with failure metadata when a backend fails', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'broken', client: failingBackend('broken', 'network down') },
        { name: 'ok', client: backend('ok', [result('https://example.com/ok')]) },
      ],
      strategy: 'order',
      failurePolicy: 'degrade',
      maxResults: 2,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual(['https://example.com/ok'])
    expect(output.failures).toEqual(['broken: network down'])
  })

  it('returns partial results only when at least one backend succeeds', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'broken', client: failingBackend('broken', 'network down') },
        { name: 'ok', client: backend('ok', [result('https://example.com/ok')]) },
      ],
      strategy: 'order',
      failurePolicy: 'partial',
      maxResults: 2,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual(['https://example.com/ok'])
  })

  it('throws when partial policy has no successful backend', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'a', client: failingBackend('a', 'a failed') },
        { name: 'b', client: failingBackend('b', 'b failed') },
      ],
      strategy: 'order',
      failurePolicy: 'partial',
      maxResults: 2,
    })

    await expect(client.search({ query: 'example' })).rejects.toThrow(
      'all websearch backends failed: a: a failed; b: b failed',
    )
  })

  it('throws immediately under fail policy when any backend fails', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'ok', client: backend('ok', [result('https://example.com/ok')]) },
        { name: 'broken', client: failingBackend('broken', 'broken down') },
      ],
      strategy: 'order',
      failurePolicy: 'fail',
      maxResults: 2,
    })

    await expect(client.search({ query: 'example' })).rejects.toThrow('broken: broken down')
  })

  it('treats a backend timeout as a failure without affecting other backends', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'slow',
          timeoutMs: 1,
          client: backend('slow', [result('https://example.com/slow')], 20),
        },
        {
          name: 'fast',
          timeoutMs: 1000,
          client: backend('fast', [result('https://example.com/fast')]),
        },
      ],
      strategy: 'order',
      failurePolicy: 'degrade',
      maxResults: 2,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual(['https://example.com/fast'])
    expect(output.failures).toEqual(['slow: slow timed out'])
  })

  it('records per-backend diagnostics and search recall without changing result order', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'slow',
          timeoutMs: 1,
          client: backend('slow', [result('https://example.com/slow')], 20),
        },
        {
          name: 'ok',
          client: backend('ok', [
            result('https://example.com/ok'),
            result('https://example.com/ok#fragment'),
          ]),
        },
      ],
      strategy: 'order',
      failurePolicy: 'partial',
      maxResults: 5,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results.map((item) => item.url)).toEqual(['https://example.com/ok'])
    expect(output.diagnostics?.backends).toEqual([
      expect.objectContaining({
        name: 'slow',
        status: 'timeout',
        backendAttemptId: expect.any(String),
        durationMs: expect.any(Number),
        resultCount: 0,
        sourceIds: [],
      }),
      expect.objectContaining({
        name: 'ok',
        status: 'succeeded',
        backendAttemptId: expect.any(String),
        durationMs: expect.any(Number),
        resultCount: 2,
        sourceIds: [expect.any(String), expect.any(String)],
      }),
    ])
    expect(output.diagnostics?.fallback).toBe('partial-results')
    expect(output.diagnostics?.recall).toEqual(
      expect.objectContaining({
        stage: 'search',
        discoveredCount: 2,
        retainedCount: 1,
        droppedReasons: { 'duplicate-url': 1 },
      }),
    )
  })

  it('marks an empty backend result explicitly', async () => {
    const client = new MultiWebSearchClient({
      backends: [{ name: 'empty', client: backend('empty', []) }],
      strategy: 'order',
      maxResults: 2,
    })

    const output = await client.search({ query: 'no matches' })

    expect(output.diagnostics?.backends).toEqual([
      expect.objectContaining({
        name: 'empty',
        status: 'empty',
        errorCode: 'empty-results',
        fallbackReason: 'empty-results',
        resultCount: 0,
      }),
    ])
    expect(output.diagnostics?.fallback).toBe('empty-results')
  })

  it('returns an empty result under ignore policy when all backends fail', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'a', client: failingBackend('a', 'a failed') },
        { name: 'b', client: failingBackend('b', 'b failed') },
      ],
      strategy: 'order',
      failurePolicy: 'ignore',
      maxResults: 2,
    })

    const output = await client.search({ query: 'example' })

    expect(output.results).toEqual([])
    expect(output.failures).toBeUndefined()
  })
})
