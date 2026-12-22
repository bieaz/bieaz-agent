import { describe, expect, it } from 'vitest'
import { resolveToolProfileBudget } from '../src/index.js'

describe('tool profile budgets', () => {
  it('defines distinct bounded balanced and high-recall payload profiles', () => {
    const balanced = resolveToolProfileBudget('balanced')
    const highRecall = resolveToolProfileBudget('high-recall')

    expect(balanced).toEqual({
      maxSearchSnippetBytes: 320,
      maxSearchResultBytes: 4_096,
      maxSearchTimeoutMs: 3_500,
      maxFetchTextBytes: 3_000,
      maxExtractBytes: 4_096,
      maxFetchPayloadBytes: 8_192,
      maxFetchSegments: 12,
      maxFetchNavigationLinks: 8,
      maxFetchNavigationBytes: 800,
      maxFetchSegmentPreviewBytes: 64,
      maxFetchTimeoutMs: 7_500,
      maxToolTimeoutMs: 9_000,
    })
    expect(highRecall).toEqual({
      maxSearchSnippetBytes: 640,
      maxSearchResultBytes: 8_192,
      maxSearchTimeoutMs: 5_000,
      maxFetchTextBytes: 6_000,
      maxExtractBytes: 8_192,
      maxFetchPayloadBytes: 16_384,
      maxFetchSegments: 24,
      maxFetchNavigationLinks: 16,
      maxFetchNavigationBytes: 1_600,
      maxFetchSegmentPreviewBytes: 128,
      maxFetchTimeoutMs: 10_000,
      maxToolTimeoutMs: 12_000,
    })

    for (const key of Object.keys(balanced) as Array<keyof typeof balanced>) {
      expect(highRecall[key]).toBeGreaterThan(balanced[key])
    }
  })

  it('keeps direct library calls on the compatible default budget', () => {
    const budget = resolveToolProfileBudget()

    expect(budget.maxSearchSnippetBytes).toBe(480)
    expect(budget.maxSearchResultBytes).toBe(6_144)
    expect(budget.maxFetchTextBytes).toBe(4_000)
    expect(budget.maxExtractBytes).toBe(8_192)
    expect(budget.maxFetchPayloadBytes).toBe(12_288)
    expect(budget.maxFetchSegments).toBe(24)
    expect(budget.maxFetchNavigationLinks).toBe(12)
    expect(budget.maxFetchTimeoutMs).toBe(10_000)
    expect(budget.maxToolTimeoutMs).toBe(12_000)
  })
})
