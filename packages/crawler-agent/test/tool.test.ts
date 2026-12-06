import { describe, expect, it, vi } from 'vitest'
import type { CrawlReport, CrawlerAgent } from '../src/index.js'
import { createCrawlSiteTool } from '../src/index.js'

function completedReport(): CrawlReport {
  return {
    goal: 'crawl example',
    status: 'completed',
    stopReason: 'queue-empty',
    pagesAttempted: 1,
    pagesSucceeded: 1,
    pagesFailed: 0,
    linksDiscovered: 0,
    linksQueued: 0,
    linksSkippedDuplicate: 0,
    linksSkippedOutOfScope: 0,
    linksSkippedMaxDepth: 0,
    durationMs: 1,
    pages: [],
  }
}

describe('crawl_site tool', () => {
  it('exposes only model-safe task parameters', () => {
    const agent: CrawlerAgent = { run: vi.fn() }
    const tool = createCrawlSiteTool(agent)

    expect(Object.keys(tool.parameters.properties ?? {})).toEqual([
      'goal',
      'seedUrl',
      'scope',
      'maxPages',
      'maxDepth',
      'minIntervalMs',
      'maxRetries',
    ])
    expect(tool.parameters.properties).not.toHaveProperty('requestGuard')
    expect(tool.parameters.required).toEqual(['goal', 'seedUrl'])
    expect(tool.parameters.additionalProperties).toBe(false)
  })

  it('builds a single-seed policy task and returns a JSON report', async () => {
    const report = completedReport()
    const run = vi.fn(async () => report)
    const agent: CrawlerAgent = { run }
    const tool = createCrawlSiteTool(agent)

    const result = await tool.execute({
      goal: 'crawl example',
      seedUrl: 'https://example.com/',
      scope: 'host',
      maxPages: 4,
      maxDepth: 2,
      minIntervalMs: 100,
      maxRetries: 1,
    })

    expect(run).toHaveBeenCalledWith({
      goal: 'crawl example',
      seedUrls: ['https://example.com/'],
      policy: {
        scope: { type: 'host' },
        maxPages: 4,
        maxDepth: 2,
        minIntervalMs: 100,
        maxRetries: 1,
      },
    })
    expect(JSON.parse(result.content)).toEqual(report)
  })

  it('does not inject HTTP or security internals into the task', async () => {
    const run = vi.fn(async () => completedReport())
    const agent: CrawlerAgent = { run }
    const tool = createCrawlSiteTool(agent)

    await tool.execute({ goal: 'minimal task', seedUrl: 'https://example.com/' })

    expect(run).toHaveBeenCalledWith({
      goal: 'minimal task',
      seedUrls: ['https://example.com/'],
      policy: {},
    })
  })
})
