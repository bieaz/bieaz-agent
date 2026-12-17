import { createBudgetExhaustedToolResult } from '@crawler-agent/core/index.js'
import type { ToolDefinition } from '@crawler-agent/core/index.js'
import type { CrawlScope, CrawlerAgent, CrawlTask } from './types.js'

export function createCrawlSiteTool(agent: CrawlerAgent): ToolDefinition {
  return {
    name: 'crawl_site',
    description:
      'Crawl a site deterministically under task scope, depth, page, rate, and retry limits.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        goal: {
          type: 'string',
          minLength: 1,
          description: 'The crawl goal recorded in the task report.',
        },
        seedUrl: {
          type: 'string',
          minLength: 1,
          description: 'The single starting URL for the crawl.',
        },
        scope: {
          type: 'string',
          enum: ['origin', 'host'],
          description: 'Keep crawling within the seed origin or anywhere on the seed hostname.',
        },
        maxPages: {
          type: 'integer',
          minimum: 1,
          description: 'Maximum unique pages to attempt.',
        },
        maxDepth: {
          type: 'integer',
          minimum: 0,
          description: 'Maximum link depth from the seed.',
        },
        minIntervalMs: {
          type: 'integer',
          minimum: 0,
          description: 'Minimum delay between requests to the same host.',
        },
        maxRetries: {
          type: 'integer',
          minimum: 0,
          description: 'Maximum retries for transient page failures.',
        },
      },
      required: ['goal', 'seedUrl'],
      additionalProperties: false,
    },
    async execute(input, context) {
      const runState = context?.runState
      if (runState !== undefined) {
        const exhausted = runState.checkBudget('maxRedirects')
        if (exhausted.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(exhausted)
        }
      }
      const policy: {
        scope?: CrawlScope
        maxPages?: number
        maxDepth?: number
        minIntervalMs?: number
        maxRetries?: number
        maxRedirects?: number
      } = {}
      if (input.scope === 'origin' || input.scope === 'host') {
        policy.scope = { type: input.scope }
      }
      if (typeof input.maxPages === 'number') policy.maxPages = input.maxPages
      if (typeof input.maxDepth === 'number') policy.maxDepth = input.maxDepth
      if (typeof input.minIntervalMs === 'number') policy.minIntervalMs = input.minIntervalMs
      if (typeof input.maxRetries === 'number') policy.maxRetries = input.maxRetries
      if (runState !== undefined) {
        policy.maxRedirects = Math.min(
          policy.maxRedirects ?? Number.POSITIVE_INFINITY,
          runState.remainingRedirects(),
        )
      }

      const task: CrawlTask = {
        goal: String(input.goal),
        seedUrls: [String(input.seedUrl)],
        policy,
      }
      const report = await agent.run(task)
      if (runState !== undefined) {
        const recorded = runState.recordRedirects(report.redirectsFollowed ?? 0)
        if (recorded.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(recorded)
        }
      }
      return { content: JSON.stringify(report, null, 2) }
    },
  }
}
