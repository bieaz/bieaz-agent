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

  it('defaults each backend timeout to 15 seconds and forwards the effective timeout', async () => {
    let observedTimeoutMs: number | undefined
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'capture',
          client: {
            async search(input) {
              observedTimeoutMs = input.timeoutMs
              return { provider: 'capture', query: input.query, results: [] }
            },
          },
        },
      ],
      failurePolicy: 'ignore',
    })

    await client.search({ query: 'default timeout' })

    expect(observedTimeoutMs).toBe(15_000)
  })

  it('aborts the underlying backend request when the backend timeout fires', async () => {
    let observedSignal: AbortSignal | undefined
    let aborted = false
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'slow',
          timeoutMs: 5,
          client: {
            search(input) {
              observedSignal = input.signal
              return new Promise((_resolve, reject) => {
                input.signal?.addEventListener(
                  'abort',
                  () => {
                    aborted = true
                    reject(new Error('backend aborted'))
                  },
                  { once: true },
                )
              })
            },
          },
        },
      ],
      failurePolicy: 'ignore',
    })

    const output = await client.search({ query: 'slow backend' })

    expect(output.results).toEqual([])
    expect(aborted).toBe(true)
    expect(observedSignal?.aborted).toBe(true)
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

describe('multi websearch fallback mode', () => {
  function trackingBackend(
    name: string,
    results: WebSearchResultItem[],
    calls: string[],
    delayMs = 0,
  ): WebSearchClient {
    return {
      async search(input) {
        calls.push(name)
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
        return { provider: name, query: input.query, results }
      },
    }
  }

  it('stops at the first non-empty backend and marks later backends skipped', async () => {
    const calls: string[] = []
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'primary',
          client: trackingBackend('primary', [result('https://primary.example/1')], calls),
        },
        {
          name: 'secondary',
          client: trackingBackend('secondary', [result('https://secondary.example/1')], calls),
        },
      ],
      mode: 'fallback',
      maxResults: 3,
    })

    const output = await client.search({ query: 'fallback' })

    expect(calls).toEqual(['primary'])
    expect(output.results.map((item) => item.url)).toEqual(['https://primary.example/1'])
    expect(output.diagnostics?.backends).toEqual([
      expect.objectContaining({ name: 'primary', status: 'succeeded' }),
      expect.objectContaining({ name: 'secondary', status: 'skipped' }),
    ])
  })

  it('continues after an empty primary backend', async () => {
    const calls: string[] = []
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'empty', client: trackingBackend('empty', [], calls) },
        {
          name: 'next',
          client: trackingBackend('next', [result('https://next.example/1')], calls),
        },
      ],
      mode: 'fallback',
      maxResults: 3,
    })

    const output = await client.search({ query: 'empty fallback' })

    expect(calls).toEqual(['empty', 'next'])
    expect(output.results.map((item) => item.url)).toEqual(['https://next.example/1'])
    expect(output.diagnostics?.backends.map((backend) => backend.status)).toEqual([
      'empty',
      'succeeded',
    ])
    expect(output.failures).toContain('empty: no results')
  })

  it('continues after a timed-out or failed primary backend', async () => {
    const timeoutCalls: string[] = []
    const timeoutClient = new MultiWebSearchClient({
      backends: [
        {
          name: 'slow',
          timeoutMs: 1,
          client: trackingBackend('slow', [result('https://slow.example/1')], timeoutCalls, 20),
        },
        {
          name: 'next',
          client: trackingBackend('next', [result('https://next.example/1')], timeoutCalls),
        },
      ],
      mode: 'fallback',
      maxResults: 3,
    })
    const timedOut = await timeoutClient.search({ query: 'timeout fallback' })
    expect(timeoutCalls).toEqual(['slow', 'next'])
    expect(timedOut.results.map((item) => item.url)).toEqual(['https://next.example/1'])
    expect(timedOut.diagnostics?.backends.map((backend) => backend.status)).toEqual([
      'timeout',
      'succeeded',
    ])

    const failureCalls: string[] = []
    const failureClient = new MultiWebSearchClient({
      backends: [
        { name: 'broken', client: failingBackend('broken', 'network down') },
        {
          name: 'next',
          client: trackingBackend('next', [result('https://next.example/2')], failureCalls),
        },
      ],
      mode: 'fallback',
      maxResults: 3,
    })
    const failed = await failureClient.search({ query: 'failure fallback' })
    expect(failureCalls).toEqual(['next'])
    expect(failed.results.map((item) => item.url)).toEqual(['https://next.example/2'])
    expect(failed.diagnostics?.backends.map((backend) => backend.status)).toEqual([
      'failed',
      'succeeded',
    ])
  })

  it('returns structured failures and diagnostics when every backend fails', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'a', client: failingBackend('a', 'a failed') },
        { name: 'b', client: failingBackend('b', 'b failed') },
      ],
      mode: 'fallback',
    })

    const output = await client.search({ query: 'all failed' })

    expect(output.results).toEqual([])
    expect(output.failures).toEqual(['a: a failed', 'b: b failed'])
    expect(output.diagnostics?.backends.map((backend) => backend.status)).toEqual([
      'failed',
      'failed',
    ])
    expect(output.diagnostics?.fallback).toBe('all-backends-failed')
  })

  it('returns empty-results diagnostics when every fallback backend is empty', async () => {
    const calls: string[] = []
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'a', client: trackingBackend('a', [], calls) },
        { name: 'b', client: trackingBackend('b', [], calls) },
      ],
      mode: 'fallback',
    })

    const output = await client.search({ query: 'all empty' })

    expect(calls).toEqual(['a', 'b'])
    expect(output.results).toEqual([])
    expect(output.failures).toEqual(['a: no results', 'b: no results'])
    expect(output.diagnostics?.fallback).toBe('empty-results')
  })

  it('keeps fanout fusion behavior unchanged when mode is fanout', async () => {
    const calls: string[] = []
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'a',
          client: trackingBackend('a', [result('https://a.example/1')], calls),
        },
        {
          name: 'b',
          client: trackingBackend('b', [result('https://b.example/1')], calls),
        },
      ],
      mode: 'fanout',
      strategy: 'order',
      maxResults: 3,
    })

    const output = await client.search({ query: 'fanout' })

    expect(calls).toEqual(['a', 'b'])
    expect(output.results.map((item) => item.url)).toEqual([
      'https://a.example/1',
      'https://b.example/1',
    ])
  })

  it('does not let a failed backend weight suppress the fallback winner results', async () => {
    const client = new MultiWebSearchClient({
      backends: [
        { name: 'failed', weight: 9, client: failingBackend('failed', 'network down') },
        {
          name: 'winner',
          weight: 1,
          client: backend('winner', [result('https://winner.example/1')]),
        },
      ],
      mode: 'fallback',
      strategy: 'weighted',
      maxResults: 1,
    })

    const output = await client.search({ query: 'weighted fallback' })

    expect(output.results.map((item) => item.url)).toEqual(['https://winner.example/1'])
  })
})
