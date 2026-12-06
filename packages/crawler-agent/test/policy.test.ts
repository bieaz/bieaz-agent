import { describe, expect, it } from 'vitest'
import {
  CrawlerTaskError,
  DEFAULT_CRAWLER_POLICY,
  isUrlInScope,
  resolveCrawlerPolicy,
} from '../src/index.js'

describe('crawler policy', () => {
  it('merges overrides over defaults', () => {
    expect(
      resolveCrawlerPolicy({
        scope: { type: 'host' },
        maxPages: 2,
        maxDepth: 3,
      }),
    ).toEqual({
      ...DEFAULT_CRAWLER_POLICY,
      scope: { type: 'host' },
      maxPages: 2,
      maxDepth: 3,
    })
  })

  it('validates numeric policy bounds', () => {
    expect(() => resolveCrawlerPolicy({ maxPages: 0 })).toThrow(CrawlerTaskError)
    expect(() => resolveCrawlerPolicy({ maxDepth: -1 })).toThrow(CrawlerTaskError)
    expect(() => resolveCrawlerPolicy({ minIntervalMs: -1 })).toThrow(CrawlerTaskError)
    expect(() => resolveCrawlerPolicy({ maxRetries: -1 })).toThrow(CrawlerTaskError)
    expect(() => resolveCrawlerPolicy({ requestTimeoutMs: 0 })).toThrow(CrawlerTaskError)
    expect(() => resolveCrawlerPolicy({ maxDurationMs: 0 })).toThrow(CrawlerTaskError)
  })

  it('enforces origin scope', () => {
    const policy = resolveCrawlerPolicy({ scope: { type: 'origin' } })
    const seeds = ['https://example.com/start']

    expect(isUrlInScope(new URL('https://example.com/other'), policy, seeds)).toBe(true)
    expect(isUrlInScope(new URL('https://other.example/'), policy, seeds)).toBe(false)
    expect(isUrlInScope(new URL('http://example.com/'), policy, seeds)).toBe(false)
    expect(isUrlInScope(new URL('https://example.com:8443/'), policy, seeds)).toBe(false)
  })

  it('allows protocol and port changes in host scope', () => {
    const policy = resolveCrawlerPolicy({ scope: { type: 'host' } })
    const seeds = ['https://example.com/start']

    expect(isUrlInScope(new URL('http://example.com:8080/other'), policy, seeds)).toBe(true)
    expect(isUrlInScope(new URL('https://sub.example.com/'), policy, seeds)).toBe(false)
  })

  it('requires seeds to belong to an allowlist', () => {
    const policy = resolveCrawlerPolicy({
      scope: { type: 'allowlist', hosts: ['example.com', 'docs.example.com'] },
    })

    expect(
      isUrlInScope(new URL('https://docs.example.com/page'), policy, ['https://example.com/start']),
    ).toBe(true)
    expect(
      isUrlInScope(new URL('https://other.example/page'), policy, ['https://example.com/start']),
    ).toBe(false)
  })
})
