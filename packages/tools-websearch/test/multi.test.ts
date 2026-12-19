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

describe('multi websearch backend health fan-out', () => {
  function countingBackend(name: string, results: WebSearchResultItem[], delayMs = 0) {
    let calls = 0
    return {
      client: {
        async search(input: { query: string }) {
          calls++
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs))
          }
          return { provider: name, query: input.query, results }
        },
      } satisfies WebSearchClient,
      calls: () => calls,
    }
  }

  it('limits fan-out after observing a slow backend while preserving legitimate sources', async () => {
    const fast = countingBackend('fast', [
      result('https://fast.example/1'),
      result('https://fast.example/2'),
    ])
    const slow = countingBackend(
      'slow',
      [result('https://slow.example/only', 'Slow legitimate source')],
      40,
    )
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'fast', client: fast.client, timeoutMs: 1000 },
        { name: 'slow', client: slow.client, timeoutMs: 1000 },
      ],
      strategy: 'order',
      backendHealth: { slowThresholdMs: 10 },
    })

    const first = await client.search({ query: 'first', maxResults: 3 })

    expect(fast.calls()).toBe(1)
    expect(slow.calls()).toBe(1)
    expect(first.results.map((item) => item.url)).toEqual([
      'https://fast.example/1',
      'https://fast.example/2',
      'https://slow.example/only',
    ])
    expect(first.results[2]).toMatchObject({
      url: 'https://slow.example/only',
      provider: 'slow',
    })
    expect(first.diagnostics?.backends.map((backend) => backend.status)).toEqual([
      'succeeded',
      'succeeded',
    ])

    const second = await client.search({ query: 'second', maxResults: 2 })

    expect(fast.calls()).toBe(2)
    expect(slow.calls()).toBe(1)
    expect(second.results.map((item) => item.url)).toEqual([
      'https://fast.example/1',
      'https://fast.example/2',
    ])
    expect(second.diagnostics?.backends).toEqual([
      expect.objectContaining({ name: 'fast', status: 'succeeded' }),
      expect.objectContaining({
        name: 'slow',
        status: 'skipped',
        errorCode: 'fanout-limited',
        fallbackReason: 'fanout-limited',
      }),
    ])

    const third = await client.search({ query: 'third', maxResults: 3 })

    expect(fast.calls()).toBe(3)
    expect(slow.calls()).toBe(2)
    expect(third.results.map((item) => item.url)).toEqual([
      'https://fast.example/1',
      'https://fast.example/2',
      'https://slow.example/only',
    ])
    expect(third.diagnostics?.backends.map((backend) => backend.name)).toEqual(['fast', 'slow'])
  })

  it('applies a per-search timeout to backend execution', async () => {
    const slow: WebSearchClient = {
      async search(input) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        return {
          provider: 'slow',
          query: input.query,
          results: [result('https://slow.example/1')],
        }
      },
    }
    const client = new MultiWebSearchClient({
      backends: [{ name: 'slow', client: slow, timeoutMs: 1_000 }],
      failurePolicy: 'ignore',
    })

    const output = await client.search({ query: 'slow', timeoutMs: 5 })

    expect(output.results).toEqual([])
    expect(output.diagnostics?.backends[0]).toMatchObject({
      name: 'slow',
      status: 'timeout',
      errorCode: 'timeout',
    })
  })

  it('does not turn backend latency into source credibility', async () => {
    const fast = countingBackend('fast', [result('https://fast.example/1')])
    const slow = countingBackend('slow', [result('https://slow.example/1')], 40)
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'fast', client: fast.client },
        { name: 'slow', client: slow.client },
      ],
      strategy: 'rrf',
      backendHealth: { slowThresholdMs: 10 },
    })

    const first = await client.search({ query: 'first', maxResults: 2 })
    const slowResult = first.results.find((item) => item.url === 'https://slow.example/1')

    expect(slowResult).toEqual(
      expect.objectContaining({
        url: 'https://slow.example/1',
        provider: 'slow',
        score: expect.any(Number),
        rank: expect.any(Number),
      }),
    )
    expect(slowResult?.score).toBeCloseTo(1 / 61, 10)
  })
})

describe('multi websearch source identity passthrough', () => {
  it('normalizes canonical identity and preserves redirect, digest, and freshness metadata', async () => {
    const digest = `sha256:${'d'.repeat(64)}`
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'identity',
          client: backend('identity', [
            {
              title: 'Identity result',
              url: 'https://EXAMPLE.com:443/article?utm_source=news',
              redirectChain: ['https://short.example/article'],
              contentDigest: digest,
              domain: 'example.com',
              publishedAt: '2025-01-01T00:00:00.000Z',
              updatedAt: '2026-12-16T00:00:00.000Z',
            },
          ]),
        },
      ],
      strategy: 'order',
      freshnessWeight: 1,
      freshnessReferenceTimeMs: Date.UTC(2026, 11, 17),
    })

    const output = await client.search({ query: 'identity' })

    expect(output.results[0]).toEqual(
      expect.objectContaining({
        canonicalUrl: 'https://example.com/article',
        redirectChain: ['https://short.example/article'],
        contentDigest: digest,
        domain: 'example.com',
        publishedAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        freshness: expect.any(Number),
      }),
    )
  })
})

describe('multi websearch source ranking', () => {
  it('exposes independence and quality metadata without dropping non-whitelisted sources', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'ranked',
          client: backend('ranked', [
            {
              title: 'Same domain first',
              url: 'https://same.example/a',
              rank: 1,
              quality: 'ok',
            },
            {
              title: 'Same domain second',
              url: 'https://same.example/b',
              rank: 2,
              quality: 'ok',
            },
            {
              title: 'Independent source',
              url: 'https://independent.example/1',
              rank: 1,
              quality: 'ok',
            },
            {
              title: 'Blocked source',
              url: 'https://blocked.example/page',
              rank: 1,
              quality: 'captcha',
            },
          ]),
        },
      ],
      strategy: 'order',
      maxResults: 4,
      preferredDomains: ['same.example'],
    })

    const output = await client.search({ query: 'source quality' })

    expect(output.results).toHaveLength(4)
    expect(output.results.map((item) => item.rank)).toEqual([1, 2, 3, 4])
    expect(output.results.every((item) => item.domain !== undefined)).toBe(true)
    expect(output.results.every((item) => item.sourceIndependence !== undefined)).toBe(true)
    expect(output.results.every((item) => (item.rankingReasons?.length ?? 0) > 0)).toBe(true)

    const independent = output.results.find((item) => item.url === 'https://independent.example/1')
    const sameDomainSecond = output.results.find((item) => item.url === 'https://same.example/b')
    const blocked = output.results.find((item) => item.url === 'https://blocked.example/page')

    expect(independent).toBeDefined()
    expect(sameDomainSecond).toBeDefined()
    expect(blocked).toBeDefined()
    expect(sameDomainSecond!.sourceIndependence).toBeLessThan(independent!.sourceIndependence!)
    expect(blocked!.quality).toBe('captcha')
    expect(independent!.rankingReasons).not.toContain('preferred-domain')
  })
})
