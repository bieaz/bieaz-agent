import type { CrawlPageResult, CrawlReport, CrawlStopReason } from './types.js'

export function createCrawlReport(
  goal: string,
  pages: readonly CrawlPageResult[],
  counters: Pick<
    CrawlReport,
    | 'linksDiscovered'
    | 'linksQueued'
    | 'linksSkippedDuplicate'
    | 'linksSkippedOutOfScope'
    | 'linksSkippedMaxDepth'
    | 'redirectsFollowed'
  >,
  stopReason: CrawlStopReason,
  durationMs: number,
): CrawlReport {
  const pagesSucceeded = pages.filter((page) => page.status === 'succeeded').length
  const pagesFailed = pages.length - pagesSucceeded
  return {
    goal,
    status: resolveStatus(pagesSucceeded, pagesFailed, stopReason),
    stopReason,
    pagesAttempted: pages.length,
    pagesSucceeded,
    pagesFailed,
    ...counters,
    durationMs,
    pages,
  }
}

export function createInvalidTaskReport(goal: string, durationMs: number): CrawlReport {
  return {
    goal,
    status: 'failed',
    stopReason: 'invalid-task',
    pagesAttempted: 0,
    pagesSucceeded: 0,
    pagesFailed: 0,
    linksDiscovered: 0,
    linksQueued: 0,
    linksSkippedDuplicate: 0,
    linksSkippedOutOfScope: 0,
    linksSkippedMaxDepth: 0,
    redirectsFollowed: 0,
    durationMs,
    pages: [],
  }
}

function resolveStatus(
  pagesSucceeded: number,
  pagesFailed: number,
  stopReason: CrawlStopReason,
): CrawlReport['status'] {
  if (pagesSucceeded === 0) return 'failed'
  if (pagesFailed > 0 || stopReason === 'max-duration' || stopReason === 'max-redirects') {
    return 'partial'
  }
  return 'completed'
}
