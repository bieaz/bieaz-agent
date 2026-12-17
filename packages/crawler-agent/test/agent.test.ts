import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebFetchClient, WebFetchError } from '@crawler-agent/tools-webfetch/index.js'
import type { FetchedPage } from '@crawler-agent/tools-webfetch/index.js'
import { createCrawlerAgent } from '../src/index.js'
import type { CrawlPageFetcher, CrawlTask } from '../src/index.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function fetchedPage(finalUrl: string, body = '<p>page</p>', status = 200): FetchedPage {
  return { finalUrl, status, contentLength: body.length, body, redirects: [] }
}

async function finishWithFakeTimers<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync()
  return promise
}

function pageResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

describe('CrawlerAgent core', () => {
  it('crawls deterministically in BFS order and honors max depth and URL deduplication', async () => {
    const calls: string[] = []
    const client = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async (input) => {
        calls.push(String(input))
        switch (String(input)) {
          case 'https://example.com/':
            return pageResponse(
              '<title>Root</title><a href="/a">A</a><a href="/b#top">B</a><a href="/a">A2</a>',
            )
          case 'https://example.com/a':
            return pageResponse('<title>A</title><a href="/a1">A1</a>')
          case 'https://example.com/b':
            return pageResponse('<title>B</title><a href="/b1">B1</a>')
          default:
            return pageResponse('<title>Unexpected</title>')
        }
      },
    })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'crawl example',
      seedUrls: ['https://example.com/#top'],
      policy: { maxDepth: 1, maxPages: 10, minIntervalMs: 0, maxRetries: 0 },
    })

    expect(calls).toEqual([
      'https://example.com/',
      'https://example.com/a',
      'https://example.com/b',
    ])
    expect(report.pages.map((page) => page.requestedUrl)).toEqual(calls)
    expect(report.pages.map((page) => page.depth)).toEqual([0, 1, 1])
    expect(report.pages.map((page) => page.title)).toEqual(['Root', 'A', 'B'])
    expect(report.linksDiscovered).toBe(5)
    expect(report.linksQueued).toBe(2)
    expect(report.linksSkippedDuplicate).toBe(1)
    expect(report.linksSkippedMaxDepth).toBe(2)
    expect(report.stopReason).toBe('queue-empty')
    expect(report.status).toBe('completed')
  })

  it('honors maxDepth zero', async () => {
    const client = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async () => pageResponse('<a href="/next">Next</a>'),
    })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'root only',
      seedUrls: ['https://example.com/'],
      policy: { maxDepth: 0, minIntervalMs: 0, maxRetries: 0 },
    })

    expect(report.pagesAttempted).toBe(1)
    expect(report.linksSkippedMaxDepth).toBe(1)
    expect(report.stopReason).toBe('queue-empty')
  })

  it('stops when maxPages is reached while tasks remain queued', async () => {
    const client = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async (input) =>
        String(input) === 'https://example.com/'
          ? pageResponse('<a href="/a">A</a><a href="/b">B</a>')
          : pageResponse('<p>page</p>'),
    })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'page budget',
      seedUrls: ['https://example.com/'],
      policy: { maxPages: 2, minIntervalMs: 0, maxRetries: 0 },
    })

    expect(report.pagesAttempted).toBe(2)
    expect(report.stopReason).toBe('max-pages')
    expect(report.status).toBe('completed')
  })

  it('rejects an out-of-scope redirect before the second DNS lookup or fetch', async () => {
    const resolveHostname = vi.fn(publicDns)
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'https://other.example/final' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'redirect boundary',
      seedUrls: ['https://example.com/start'],
      policy: { minIntervalMs: 0, maxRetries: 0 },
    })

    expect(report.status).toBe('failed')
    expect(report.pages[0]?.error).toContain('outside crawl scope')
    expect(resolveHostname).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects a final URL outside scope without parsing links', async () => {
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        await input.requestGuard?.(new URL(input.url))
        return {
          finalUrl: 'https://other.example/final',
          status: 200,
          contentType: 'text/html',
          contentLength: 30,
          body: '<a href="/leak">Leak</a>',
          redirects: [],
        }
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'final url boundary',
      seedUrls: ['https://example.com/start'],
      policy: { minIntervalMs: 0, maxRetries: 0 },
    })

    expect(report.status).toBe('failed')
    expect(report.pages[0]?.error).toContain('outside crawl scope')
    expect(report.pages[0]?.discoveredLinks).toBe(0)
    expect(report.linksQueued).toBe(0)
  })

  it('counts failed pages and continues with successful queue items', async () => {
    const client = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async (input) => {
        const url = String(input)
        if (url === 'https://example.com/') {
          return pageResponse('<a href="/bad">Bad</a><a href="/good">Good</a>')
        }
        if (url.endsWith('/bad')) return pageResponse('bad', 500)
        return pageResponse('<title>Good</title>')
      },
    })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'partial failure',
      seedUrls: ['https://example.com/'],
      policy: { minIntervalMs: 0, maxRetries: 0 },
    })

    expect(report.status).toBe('partial')
    expect(report.pagesAttempted).toBe(3)
    expect(report.pagesSucceeded).toBe(2)
    expect(report.pagesFailed).toBe(1)
    expect(report.pages.find((page) => page.requestedUrl.endsWith('/bad'))?.httpStatus).toBe(500)
  })

  it('returns a structured invalid-task report', async () => {
    const client = new WebFetchClient({ resolveHostname: publicDns })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({ goal: '   ', seedUrls: [] })

    expect(report).toMatchObject({
      status: 'failed',
      stopReason: 'invalid-task',
      pagesAttempted: 0,
      pagesSucceeded: 0,
      pagesFailed: 0,
    })
    expect(report.pages).toEqual([])
  })

  it('returns a structured invalid-task report for malformed runtime input', async () => {
    const client = new WebFetchClient({ resolveHostname: publicDns })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({} as CrawlTask)

    expect(report).toMatchObject({
      status: 'failed',
      stopReason: 'invalid-task',
      pagesAttempted: 0,
      pagesSucceeded: 0,
      pagesFailed: 0,
    })
    expect(report.pages).toEqual([])
  })
})

describe('CrawlerAgent operational controls', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('spaces requests to the same host', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const calls: number[] = []
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        calls.push(Date.now())
        return String(input.url) === 'https://example.com/'
          ? fetchedPage(input.url, '<a href="/next">Next</a>')
          : fetchedPage(input.url)
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'rate limit',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 100, maxRetries: 0 },
      }),
    )

    expect(calls).toEqual([0, 100])
    expect(report.pagesAttempted).toBe(2)
  })

  it('applies rate limiting to retries as well as first attempts', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const calls: number[] = []
    let attempts = 0
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        calls.push(Date.now())
        attempts++
        if (attempts === 1) throw new WebFetchError('network-error', 'temporary failure')
        return fetchedPage(input.url)
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'retry rate limit',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 400, maxRetries: 1 },
      }),
    )

    expect(calls).toEqual([0, 400])
    expect(report.pages[0]?.attempts).toBe(2)
  })

  it.each(['timeout', 'network-error'] as const)(
    'retries typed transient %s errors',
    async (code) => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      let attempts = 0
      const client: CrawlPageFetcher = {
        async fetchPage(input) {
          attempts++
          if (attempts === 1) throw new WebFetchError(code, 'temporary failure')
          return fetchedPage(input.url)
        },
      }
      const agent = createCrawlerAgent({ client })

      const report = await finishWithFakeTimers(
        agent.run({
          goal: 'transient retry',
          seedUrls: ['https://example.com/'],
          policy: { minIntervalMs: 0, maxRetries: 1 },
        }),
      )

      expect(attempts).toBe(2)
      expect(report.pages[0]?.attempts).toBe(2)
      expect(report.status).toBe('completed')
    },
  )

  it.each([408, 425, 429, 500, 502, 503, 504])('retries HTTP %s responses', async (status) => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let attempts = 0
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        attempts++
        return attempts === 1 ? fetchedPage(input.url, 'busy', status) : fetchedPage(input.url)
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'http retry',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 0, maxRetries: 1 },
      }),
    )

    expect(attempts).toBe(2)
    expect(report.status).toBe('completed')
  })

  it('retries retryable HTTP statuses when the error body is not HTML', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let attempts = 0
    const client = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async () => {
        attempts++
        if (attempts === 1) {
          return new Response('{"error":"busy"}', {
            status: 429,
            headers: { 'content-type': 'application/json' },
          })
        }
        return pageResponse('<title>Recovered</title>')
      },
    })
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'retry non-html error',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 0, maxRetries: 1 },
      }),
    )

    expect(attempts).toBe(2)
    expect(report.status).toBe('completed')
    expect(report.pages[0]?.httpStatus).toBe(200)
  })

  it('does not retry permanent 4xx responses', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let attempts = 0
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        attempts++
        return fetchedPage(input.url, 'missing', 404)
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'permanent failure',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 0, maxRetries: 2 },
      }),
    )

    expect(attempts).toBe(1)
    expect(report.pages[0]?.httpStatus).toBe(404)
    expect(report.status).toBe('failed')
  })

  it('stops retrying at the configured retry limit', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let attempts = 0
    const client: CrawlPageFetcher = {
      async fetchPage() {
        attempts++
        throw new WebFetchError('network-error', 'still unavailable')
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'retry limit',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 0, maxRetries: 2 },
      }),
    )

    expect(attempts).toBe(3)
    expect(report.pages[0]?.attempts).toBe(3)
    expect(report.status).toBe('failed')
  })

  it('uses a fixed 250 ms retry backoff', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const calls: number[] = []
    let attempts = 0
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        calls.push(Date.now())
        attempts++
        if (attempts === 1) throw new WebFetchError('timeout', 'temporary timeout')
        return fetchedPage(input.url)
      },
    }
    const agent = createCrawlerAgent({ client })

    await finishWithFakeTimers(
      agent.run({
        goal: 'retry backoff',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 0, maxRetries: 1 },
      }),
    )

    expect(calls).toEqual([0, 250])
  })

  it('caps request timeout at the remaining task budget', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let receivedTimeout: number | undefined
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        receivedTimeout = input.timeoutMs
        return fetchedPage(input.url)
      },
    }
    const agent = createCrawlerAgent({ client })

    await finishWithFakeTimers(
      agent.run({
        goal: 'remaining budget',
        seedUrls: ['https://example.com/'],
        policy: {
          minIntervalMs: 0,
          maxRetries: 0,
          requestTimeoutMs: 5000,
          maxDurationMs: 1000,
        },
      }),
    )

    expect(receivedTimeout).toBe(1000)
  })

  it('returns a partial report when the task budget expires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let attempts = 0
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        attempts++
        vi.setSystemTime(501)
        return fetchedPage(input.url, '<a href="/next">Next</a>')
      },
    }
    const agent = createCrawlerAgent({ client })

    const report = await finishWithFakeTimers(
      agent.run({
        goal: 'task budget',
        seedUrls: ['https://example.com/'],
        policy: { minIntervalMs: 0, maxRetries: 0, maxDurationMs: 500 },
      }),
    )

    expect(attempts).toBe(1)
    expect(report.pagesAttempted).toBe(1)
    expect(report.stopReason).toBe('max-duration')
    expect(report.status).toBe('partial')
  })
})

describe('CrawlerAgent redirect budget', () => {
  it('stops when cumulative redirect hops exceed the policy budget', async () => {
    const fetchImpl = vi.fn(async (input: URL) => {
      switch (input.pathname) {
        case '/start':
          return new Response(null, {
            status: 302,
            headers: { location: '/a' },
          })
        case '/a':
          return pageResponse('<a href="/b">B</a>')
        case '/b':
          return new Response(null, {
            status: 302,
            headers: { location: '/c' },
          })
        default:
          return pageResponse('<p>final</p>')
      }
    })
    const client = new WebFetchClient({ resolveHostname: publicDns, fetchImpl })
    const agent = createCrawlerAgent({ client })

    const report = await agent.run({
      goal: 'redirect budget',
      seedUrls: ['https://example.com/start'],
      policy: { maxDepth: 1, maxPages: 10, minIntervalMs: 0, maxRetries: 0, maxRedirects: 1 },
    })

    expect(report.stopReason).toBe('max-redirects')
    expect(report.status).toBe('partial')
    expect(report.redirectsFollowed).toBe(1)
    expect(report.pagesAttempted).toBe(2)
    expect(report.pagesSucceeded).toBe(1)
    expect(report.pages[1]?.error).toContain('too many redirects: 0')
  })
})
