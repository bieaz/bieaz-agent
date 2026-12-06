import { describe, expect, it } from 'vitest'
import { CrawlerPolicyError, normalizeCrawlUrl } from '../src/index.js'

describe('normalizeCrawlUrl', () => {
  it('removes fragments and normalizes default ports without changing resource semantics', () => {
    expect(normalizeCrawlUrl(' HTTPS://Example.COM:443/a/../b?b=2&a=1#section ')).toBe(
      'https://example.com/b?b=2&a=1',
    )
    expect(normalizeCrawlUrl('https://example.com/path/')).toBe('https://example.com/path/')
  })

  it('resolves relative links against a base URL', () => {
    expect(normalizeCrawlUrl('../next?x=1#top', 'https://example.com/a/start')).toBe(
      'https://example.com/next?x=1',
    )
  })

  it('rejects blank, unsupported, and credential URLs', () => {
    expect(() => normalizeCrawlUrl('   ')).toThrow(CrawlerPolicyError)
    expect(() => normalizeCrawlUrl('file:///tmp/page')).toThrow('unsupported URL protocol')
    expect(() => normalizeCrawlUrl('https://user:secret@example.com/')).toThrow(
      'URL credentials are not allowed',
    )
  })
})
