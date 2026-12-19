import { describe, expect, it } from 'vitest'
import { rankSearchSources } from '../src/source-ranking.js'
import type { SearchSourceCandidate } from '../src/source-ranking.js'

function candidate(
  url: string,
  overrides: Partial<SearchSourceCandidate> = {},
): SearchSourceCandidate {
  return {
    title: overrides.title ?? url,
    url,
    provider: overrides.provider ?? 'test-provider',
    rank: overrides.rank ?? 1,
    quality: overrides.quality ?? 'ok',
    ...overrides,
  }
}

describe('source ranking', () => {
  it('deduplicates canonical URLs and lowers same-domain independence without dropping legitimate sources', () => {
    const results = rankSearchSources(
      [
        candidate('https://example.com/a?utm_source=news', { rank: 1 }),
        candidate('https://example.com/a', { rank: 4 }),
        candidate('https://example.com/b', { rank: 2 }),
        candidate('https://other.example.com/good', { rank: 1 }),
        candidate('https://blocked.example.com/page', {
          rank: 1,
          quality: 'captcha',
        }),
      ],
      { preferredDomains: ['example.com'] },
    )

    expect(results.map((item) => item.url)).not.toContain('https://example.com/a?utm_source=news')
    expect(results).toHaveLength(4)
    expect(new Set(results.map((item) => item.url)).size).toBe(results.length)
    expect(results.map((item) => item.rank)).toEqual([1, 2, 3, 4])
    expect(results.every((item) => item.provider.length > 0)).toBe(true)
    expect(results.every((item) => item.domain.length > 0)).toBe(true)
    expect(results.every((item) => item.reasons.length > 0)).toBe(true)

    const sameDomainSecond = results.find((item) => item.url === 'https://example.com/b')
    const independent = results.find((item) => item.url === 'https://other.example.com/good')
    const captcha = results.find((item) => item.url === 'https://blocked.example.com/page')
    expect(sameDomainSecond).toBeDefined()
    expect(independent).toBeDefined()
    expect(captcha).toBeDefined()
    expect(sameDomainSecond!.sourceIndependence).toBeLessThan(independent!.sourceIndependence)
    expect(captcha!.quality).toBe('captcha')
    expect(independent!.reasons).not.toContain('preferred-domain')
  })

  it('penalizes mirrored pages across domains using canonical URL, digest, and redirect chains', () => {
    const results = rankSearchSources([
      candidate('https://alpha.example/article', {
        canonicalUrl: 'https://origin.example/article',
        contentDigest: 'sha256:same',
        redirectChain: ['https://short.example/x', 'https://alpha.example/article'],
      }),
      candidate('https://mirror.example/article', {
        canonicalUrl: 'https://origin.example/article',
        contentDigest: 'sha256:same',
        redirectChain: ['https://alpha.example/article', 'https://mirror.example/article'],
      }),
      candidate('https://independent.example/article', {
        canonicalUrl: 'https://independent.example/article',
        contentDigest: 'sha256:different',
        redirectChain: ['https://independent.example/article'],
      }),
    ])

    expect(results).toHaveLength(3)
    const alpha = results.find((item) => item.domain === 'alpha.example')
    const mirror = results.find((item) => item.domain === 'mirror.example')
    const independent = results.find((item) => item.domain === 'independent.example')
    expect(alpha).toBeDefined()
    expect(mirror).toBeDefined()
    expect(independent).toBeDefined()
    expect(alpha!.sourceIndependence).toBeLessThan(independent!.sourceIndependence)
    expect(mirror!.sourceIndependence).toBeLessThan(independent!.sourceIndependence)
    expect(alpha!.sourceIndependenceGroup).toBe(mirror!.sourceIndependenceGroup)
    expect(independent!.sourceIndependenceGroup).not.toBe(alpha!.sourceIndependenceGroup)
  })

  it('keeps ordering deterministic for equal-ranked sources', () => {
    const input = [
      candidate('https://first.example/page', { rank: 1 }),
      candidate('https://second.example/page', { rank: 1 }),
      candidate('https://third.example/page', { rank: 1 }),
    ]

    expect(rankSearchSources(input)).toEqual(rankSearchSources(input))
  })
})

describe('source freshness ranking', () => {
  it('applies freshness only when configured and does not treat missing dates as stale', () => {
    const now = Date.UTC(2026, 11, 17)
    const candidates = [
      candidate('https://recent.example/article', {
        rank: 1,
        updatedAt: '2026-12-16T00:00:00.000Z',
        publishedAt: '2020-01-01T00:00:00.000Z',
      }),
      candidate('https://missing.example/article', { rank: 1 }),
      candidate('https://old.example/article', {
        rank: 1,
        publishedAt: '2020-01-01T00:00:00.000Z',
      }),
    ]

    const defaultRanked = rankSearchSources(candidates, {
      freshnessReferenceTimeMs: now,
    })
    const weighted = rankSearchSources(candidates, {
      freshnessWeight: 1,
      freshnessReferenceTimeMs: now,
    })

    expect(defaultRanked.map((item) => item.url)).toEqual(candidates.map((item) => item.url))
    expect(defaultRanked[0]?.score).toBe(defaultRanked[1]?.score)
    expect(defaultRanked[1]?.score).toBe(defaultRanked[2]?.score)

    const recent = weighted.find((item) => item.domain === 'recent.example')
    const missing = weighted.find((item) => item.domain === 'missing.example')
    const old = weighted.find((item) => item.domain === 'old.example')
    expect(recent).toBeDefined()
    expect(missing).toBeDefined()
    expect(old).toBeDefined()
    expect(recent!.score).toBeGreaterThan(missing!.score)
    expect(missing!.score).toBeGreaterThan(old!.score)
    expect(missing!.reasons).not.toContain('freshness-old')
    expect(old!.reasons).toContain('freshness-old')
    expect(recent!.publishedAt).toBe('2020-01-01T00:00:00.000Z')
    expect(recent!.updatedAt).toBe('2026-12-16T00:00:00.000Z')
  })
})
