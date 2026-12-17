import { extractContent, parseLinks } from '@crawler-agent/tools-webfetch/index.js'
import type { FetchedLink, WebFetchError } from '@crawler-agent/tools-webfetch/index.js'
import { normalizeCrawlUrl } from './normalize.js'
import { assertUrlInScope, resolveCrawlerPolicy } from './policy.js'
import { CrawlQueue } from './queue.js'
import { createCrawlReport, createInvalidTaskReport } from './report.js'
import type {
  CrawlPageFetcher,
  CrawlPageResult,
  CrawlReport,
  CrawlerAgent,
  CrawlerAgentOptions,
  CrawlerPolicy,
  CrawlTask,
} from './types.js'

const RETRY_DELAY_MS = 250
const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504])

interface ProcessedPage {
  readonly result?: CrawlPageResult
  readonly links: readonly FetchedLink[]
  readonly budgetExhausted: boolean
  readonly redirects: number
  readonly redirectBudgetExhausted: boolean
}

interface ReportCounters {
  linksDiscovered: number
  linksQueued: number
  linksSkippedDuplicate: number
  linksSkippedOutOfScope: number
  linksSkippedMaxDepth: number
  redirectsFollowed: number
}

class CrawlDeadlineError extends Error {}

class RequestScheduler {
  private readonly lastRequestStartByHost = new Map<string, number>()

  constructor(private readonly minIntervalMs: number) {}

  async waitForSlot(url: string, notBefore: number, deadline: number): Promise<void> {
    const host = new URL(url).host
    const now = Date.now()
    const lastRequestStart = this.lastRequestStartByHost.get(host)
    const hostReadyAt = lastRequestStart === undefined ? now : lastRequestStart + this.minIntervalMs
    const waitMs = Math.max(hostReadyAt, notBefore) - now
    if (waitMs > 0) {
      if (now + waitMs >= deadline) throw new CrawlDeadlineError()
      await sleep(waitMs)
    }
    if (Date.now() >= deadline) throw new CrawlDeadlineError()
    this.lastRequestStartByHost.set(host, Date.now())
  }
}

export function createCrawlerAgent(options: CrawlerAgentOptions): CrawlerAgent {
  return {
    async run(task: CrawlTask): Promise<CrawlReport> {
      return runCrawl(options, task)
    },
  }
}

async function runCrawl(options: CrawlerAgentOptions, task: CrawlTask): Promise<CrawlReport> {
  const startedAt = Date.now()
  const rawGoal = task?.goal
  const goal = typeof rawGoal === 'string' ? rawGoal.trim() : ''
  if (!goal) return createInvalidTaskReport(goal, Date.now() - startedAt)

  let policy: CrawlerPolicy
  try {
    policy = resolveCrawlerPolicy({ ...options.policy, ...task?.policy })
  } catch {
    return createInvalidTaskReport(goal, Date.now() - startedAt)
  }

  const rawSeedUrls = task?.seedUrls
  const seedUrls = normalizeSeeds(Array.isArray(rawSeedUrls) ? rawSeedUrls : [])
  if (seedUrls.length === 0) return createInvalidTaskReport(goal, Date.now() - startedAt)

  try {
    if (policy.scope.type === 'allowlist') {
      for (const seedUrl of seedUrls) assertUrlInScope(new URL(seedUrl), policy, seedUrls)
    }
  } catch {
    return createInvalidTaskReport(goal, Date.now() - startedAt)
  }

  const maxRedirects = policy.maxRedirects ?? 5
  const deadline = startedAt + policy.maxDurationMs
  const scheduler = new RequestScheduler(policy.minIntervalMs)
  const queue = new CrawlQueue()
  const knownDepth = new Map<string, number>()
  const pages: CrawlPageResult[] = []
  const counters: ReportCounters = {
    linksDiscovered: 0,
    linksQueued: 0,
    linksSkippedDuplicate: 0,
    linksSkippedOutOfScope: 0,
    linksSkippedMaxDepth: 0,
    redirectsFollowed: 0,
  }

  for (const seedUrl of seedUrls) {
    if (knownDepth.has(seedUrl)) continue
    knownDepth.set(seedUrl, 0)
    queue.enqueue({ url: seedUrl, depth: 0 })
  }

  let stopReason: CrawlReport['stopReason'] = 'queue-empty'
  while (queue.size > 0) {
    if (Date.now() >= deadline) {
      stopReason = 'max-duration'
      break
    }

    const item = queue.dequeue()
    if (!item) break
    const remainingRedirects = Math.max(0, maxRedirects - counters.redirectsFollowed)
    const processed = await crawlPage(
      options.client,
      item.url,
      item.depth,
      policy,
      seedUrls,
      scheduler,
      deadline,
      remainingRedirects,
    )
    if (processed.result !== undefined) pages.push(processed.result)
    if (processed.redirectBudgetExhausted) {
      counters.redirectsFollowed = Math.min(
        maxRedirects,
        counters.redirectsFollowed + processed.redirects,
      )
      stopReason = 'max-redirects'
      break
    }
    counters.redirectsFollowed += processed.redirects
    if (processed.budgetExhausted) {
      stopReason = 'max-duration'
      break
    }

    discoverLinks(processed.links, item.depth, policy, seedUrls, queue, knownDepth, counters)

    if (pages.length >= policy.maxPages && queue.size > 0) {
      stopReason = 'max-pages'
      break
    }
  }

  return createCrawlReport(goal, pages, counters, stopReason, Date.now() - startedAt)
}

async function crawlPage(
  client: CrawlPageFetcher,
  requestedUrl: string,
  depth: number,
  policy: CrawlerPolicy,
  seedUrls: readonly string[],
  scheduler: RequestScheduler,
  deadline: number,
  remainingRedirects: number,
): Promise<ProcessedPage> {
  let attempts = 0
  let notBefore = 0
  let lastStatus: number | undefined
  let lastError: string | undefined

  for (;;) {
    try {
      await scheduler.waitForSlot(requestedUrl, notBefore, deadline)
    } catch (error) {
      if (!(error instanceof CrawlDeadlineError)) throw error
      if (attempts === 0) {
        return {
          links: [],
          budgetExhausted: true,
          redirects: 0,
          redirectBudgetExhausted: false,
        }
      }
      return {
        result: {
          requestedUrl,
          depth,
          status: 'failed',
          ...(lastStatus !== undefined ? { httpStatus: lastStatus } : {}),
          discoveredLinks: 0,
          attempts,
          error: lastError ?? 'request budget exhausted',
        },
        links: [],
        budgetExhausted: true,
        redirects: 0,
        redirectBudgetExhausted: false,
      }
    }

    attempts++
    try {
      const remainingBudget = Math.max(1, deadline - Date.now())
      const fetched = await client.fetchPage({
        url: requestedUrl,
        timeoutMs: Math.min(policy.requestTimeoutMs, remainingBudget),
        maxRedirects: remainingRedirects,
        requestGuard: (url) => assertUrlInScope(url, policy, seedUrls),
      })
      lastStatus = fetched.status
      const finalUrl = normalizeCrawlUrl(fetched.finalUrl)
      assertUrlInScope(new URL(finalUrl), policy, seedUrls)
      const redirects = fetched.redirects.length
      if (redirects > remainingRedirects) {
        return {
          result: {
            requestedUrl,
            finalUrl,
            depth,
            status: 'failed',
            httpStatus: fetched.status,
            discoveredLinks: 0,
            attempts,
            error: `redirect budget exhausted: ${redirects} > ${remainingRedirects}`,
          },
          links: [],
          budgetExhausted: false,
          redirects,
          redirectBudgetExhausted: true,
        }
      }

      if (fetched.status >= 200 && fetched.status < 300) {
        const links = parseLinks({ html: fetched.body, baseUrl: finalUrl, dedupe: false })
        const excerpt = extractContent({ html: fetched.body }).slice(
          0,
          policy.maxContentCharsPerPage,
        )
        return {
          result: {
            requestedUrl,
            finalUrl,
            depth,
            status: 'succeeded',
            httpStatus: fetched.status,
            ...(fetched.title !== undefined ? { title: fetched.title } : {}),
            ...(excerpt ? { excerpt } : {}),
            discoveredLinks: links.length,
            attempts,
          },
          links,
          budgetExhausted: false,
          redirects,
          redirectBudgetExhausted: false,
        }
      }

      if (RETRYABLE_HTTP_STATUSES.has(fetched.status) && attempts <= policy.maxRetries) {
        lastError = `HTTP ${fetched.status}`
        notBefore = Date.now() + RETRY_DELAY_MS
        continue
      }

      return {
        result: {
          requestedUrl,
          finalUrl,
          depth,
          status: 'failed',
          httpStatus: fetched.status,
          discoveredLinks: 0,
          attempts,
          error: `HTTP ${fetched.status}`,
        },
        links: [],
        budgetExhausted: false,
        redirects,
        redirectBudgetExhausted: false,
      }
    } catch (error) {
      lastError = describeError(error)
      if (isRetryableFetchError(error) && attempts <= policy.maxRetries) {
        notBefore = Date.now() + RETRY_DELAY_MS
        continue
      }
      const redirectBudgetExhausted = isWebFetchError(error) && error.code === 'too-many-redirects'
      return {
        result: {
          requestedUrl,
          depth,
          status: 'failed',
          ...(lastStatus !== undefined ? { httpStatus: lastStatus } : {}),
          discoveredLinks: 0,
          attempts,
          error: lastError,
        },
        links: [],
        budgetExhausted: false,
        redirects: redirectBudgetExhausted ? remainingRedirects : 0,
        redirectBudgetExhausted,
      }
    }
  }
}

function discoverLinks(
  links: readonly FetchedLink[],
  depth: number,
  policy: CrawlerPolicy,
  seedUrls: readonly string[],
  queue: CrawlQueue,
  knownDepth: Map<string, number>,
  counters: ReportCounters,
): void {
  counters.linksDiscovered += links.length
  for (const link of links) {
    let normalized: string
    try {
      normalized = normalizeCrawlUrl(link.href)
      assertUrlInScope(new URL(normalized), policy, seedUrls)
    } catch {
      counters.linksSkippedOutOfScope++
      continue
    }
    const nextDepth = depth + 1
    if (nextDepth > policy.maxDepth) {
      counters.linksSkippedMaxDepth++
      continue
    }
    enqueueUrl(queue, knownDepth, normalized, nextDepth, counters)
  }
}

function enqueueUrl(
  queue: CrawlQueue,
  knownDepth: Map<string, number>,
  url: string,
  depth: number,
  counters: ReportCounters,
): void {
  const previousDepth = knownDepth.get(url)
  if (previousDepth !== undefined && previousDepth <= depth) {
    counters.linksSkippedDuplicate++
    return
  }
  knownDepth.set(url, depth)
  queue.enqueue({ url, depth })
  counters.linksQueued++
}

function normalizeSeeds(rawSeeds: readonly unknown[]): string[] {
  const seeds: string[] = []
  for (const rawSeed of rawSeeds) {
    if (typeof rawSeed !== 'string') continue
    try {
      seeds.push(normalizeCrawlUrl(rawSeed))
    } catch {
      // Invalid seeds are omitted; an all-invalid seed set fails the task.
    }
  }
  return seeds
}

function isRetryableFetchError(error: unknown): error is WebFetchError {
  return isWebFetchError(error) && (error.code === 'timeout' || error.code === 'network-error')
}

function isWebFetchError(error: unknown): error is WebFetchError {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof (error as { readonly code?: unknown }).code === 'string'
  )
}

function describeError(error: unknown): string {
  if (isWebFetchError(error)) return `${error.code}: ${error.message}`
  return error instanceof Error ? error.message : String(error)
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
