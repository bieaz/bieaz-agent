import { describe, expect, it } from 'vitest'
import { resolveToolProfileBudget } from '../src/index.js'

describe('tool profile budgets', () => {
  it('defines distinct bounded balanced and high-recall payload profiles', () => {
    const balanced = resolveToolProfileBudget('balanced')
    const highRecall = resolveToolProfileBudget('high-recall')

    expect(balanced).toEqual({
      maxSearchSnippetBytes: 320,
      maxSearchResultBytes: 4_096,
      maxSearchTimeoutMs: 15_000,
      maxFetchTextBytes: 3_000,
      maxExtractBytes: 4_096,
      maxExtractCalls: 8,
      maxExtractCallsPerSnapshot: 3,
      maxFetchPayloadBytes: 8_192,
      maxFetchSegments: 12,
      maxFetchNavigationLinks: 8,
      maxFetchNavigationBytes: 800,
      maxFetchSegmentPreviewBytes: 64,
      maxFetchTimeoutMs: 15_000,
      maxToolTimeoutMs: 30_000,
    })
    expect(highRecall).toEqual({
      maxSearchSnippetBytes: 640,
      maxSearchResultBytes: 8_192,
      maxSearchTimeoutMs: 20_000,
      maxFetchTextBytes: 6_000,
      maxExtractBytes: 8_192,
      maxExtractCalls: 12,
      maxExtractCallsPerSnapshot: 4,
      maxFetchPayloadBytes: 16_384,
      maxFetchSegments: 24,
      maxFetchNavigationLinks: 16,
      maxFetchNavigationBytes: 1_600,
      maxFetchSegmentPreviewBytes: 128,
      maxFetchTimeoutMs: 20_000,
      maxToolTimeoutMs: 30_000,
    })

    for (const key of [
      'maxSearchSnippetBytes',
      'maxSearchResultBytes',
      'maxFetchTextBytes',
      'maxExtractBytes',
      'maxExtractCalls',
      'maxExtractCallsPerSnapshot',
      'maxFetchPayloadBytes',
      'maxFetchSegments',
      'maxFetchNavigationLinks',
      'maxFetchNavigationBytes',
      'maxFetchSegmentPreviewBytes',
    ] as const) {
      expect(highRecall[key]).toBeGreaterThan(balanced[key])
    }
  })

  it('keeps direct library calls on the compatible default budget', () => {
    const budget = resolveToolProfileBudget()

    expect(budget.maxSearchSnippetBytes).toBe(480)
    expect(budget.maxSearchResultBytes).toBe(6_144)
    expect(budget.maxFetchTextBytes).toBe(4_000)
    expect(budget.maxExtractBytes).toBe(8_192)
    expect(budget.maxExtractCalls).toBe(8)
    expect(budget.maxExtractCallsPerSnapshot).toBe(3)
    expect(budget.maxFetchPayloadBytes).toBe(12_288)
    expect(budget.maxFetchSegments).toBe(24)
    expect(budget.maxFetchNavigationLinks).toBe(12)
    expect(budget.maxSearchTimeoutMs).toBe(15_000)
    expect(budget.maxFetchTimeoutMs).toBe(15_000)
    expect(budget.maxToolTimeoutMs).toBe(30_000)
  })
})
