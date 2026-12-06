import { describe, expect, it } from 'vitest'
import { createToolRegistry } from '@crawler-agent/core/index.js'
import type { FetchedPage } from '@crawler-agent/tools-webfetch/index.js'
import { crawlerPreset } from '../src/index.js'
import type { CrawlPageFetcher } from '../src/index.js'

function fetchedPage(finalUrl: string, body = '<p>page</p>'): FetchedPage {
  return { finalUrl, status: 200, contentLength: body.length, body, redirects: [] }
}

function installContext(registry: ReturnType<typeof createToolRegistry>) {
  return {
    set: () => undefined,
    get: <T>() => registry as T,
    require: <T>() => registry as T,
    has: () => true,
    events: { emit: async () => undefined },
  }
}

describe('crawlerPreset', () => {
  it('registers only crawl_site', async () => {
    const registry = createToolRegistry()
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        return fetchedPage(input.url)
      },
    }

    await crawlerPreset({ client }).install(installContext(registry))

    expect(registry.list().map((tool) => tool.name)).toEqual(['crawl_site'])
  })

  it('applies the crawl_site page, depth, and task-budget defaults', async () => {
    const calls: { url: string; timeoutMs?: number }[] = []
    const client: CrawlPageFetcher = {
      async fetchPage(input) {
        calls.push({
          url: input.url,
          ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        })
        if (input.url === 'https://example.com/') {
          return fetchedPage(
            input.url,
            '<a href="/a">A</a><a href="/b">B</a><a href="/c">C</a><a href="/d">D</a>',
          )
        }
        return fetchedPage(input.url)
      },
    }
    const registry = createToolRegistry()
    await crawlerPreset({ client, policy: { minIntervalMs: 0 } }).install(installContext(registry))
    const tool = registry.require('crawl_site')

    const result = await tool.execute({
      goal: 'defaults',
      seedUrl: 'https://example.com/',
    })

    const report = JSON.parse(result.content) as { pagesAttempted: number }
    expect(report.pagesAttempted).toBe(3)
    expect(calls).toHaveLength(3)
    expect(calls[0]?.timeoutMs).toBeLessThanOrEqual(4000)
    expect(calls[0]?.timeoutMs).toBeGreaterThan(0)
  })
})
