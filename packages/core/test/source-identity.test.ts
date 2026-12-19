import { describe, expect, it } from 'vitest'
import { groupSourcesByIdentity, mergeToolResultSources, sourceIdentityKeys } from '../src/index.js'
import type { ToolResultSource } from '../src/index.js'

const digestA = `sha256:${'a'.repeat(64)}`
const digestB = `sha256:${'b'.repeat(64)}`

describe('source identity', () => {
  it('normalizes URL and digest identity keys without depending on sourceId shape', () => {
    const keys = sourceIdentityKeys({
      sourceId: 'https://EXAMPLE.com:443/story?utm_source=news#top',
      title: 'Story',
      url: 'https://EXAMPLE.com:443/story?utm_source=news#top',
      finalUrl: 'https://example.com/story',
      canonicalUrl: 'https://example.com/story?utm_medium=email',
      redirectChain: ['https://short.example/go', 'https://example.com/story'],
      contentDigest: digestA.toUpperCase().replace('SHA256:', 'sha256:'),
    })

    expect(keys).toEqual(
      expect.arrayContaining([
        'url:https://example.com/story',
        'digest:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      ]),
    )
    expect(keys).toContain('url:https://example.com/story')
  })

  it('merges search and fetched content by canonical, final, and URL identity', () => {
    const search: ToolResultSource = {
      sourceId: 'https://example.com/story?utm_source=news',
      title: 'Search title',
      url: 'https://example.com/story?utm_source=news',
      publishedAt: '2026-12-01T00:00:00.000Z',
      snippet: 'search snippet',
      provider: 'provider-a',
      rank: 1,
      contentDigest: digestA,
    }
    const fetched: ToolResultSource = {
      sourceId: digestB,
      title: 'Fetched title',
      url: 'https://short.example/go',
      finalUrl: 'https://example.com/story',
      redirectChain: ['https://short.example/go', 'https://example.com/story'],
      contentDigest: digestB,
      updatedAt: '2026-12-16T00:00:00.000Z',
    }

    const merged = mergeToolResultSources([search, fetched])

    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({
      sourceId: search.sourceId,
      title: 'Search title',
      url: search.url,
      finalUrl: 'https://example.com/story',
      canonicalUrl: 'https://example.com/story',
      redirectChain: ['https://short.example/go', 'https://example.com/story'],
      contentDigest: digestB,
      domain: 'example.com',
      publishedAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
      snippet: 'search snippet',
      provider: 'provider-a',
      rank: 1,
    })
  })

  it('merges mirrored sources by content digest while keeping independent sources separate', () => {
    const groups = groupSourcesByIdentity([
      {
        sourceId: 'https://alpha.example/article',
        title: 'Alpha',
        url: 'https://alpha.example/article',
        contentDigest: digestA,
      },
      {
        sourceId: 'https://mirror.example/article',
        title: 'Mirror',
        url: 'https://mirror.example/article',
        contentDigest: digestA,
      },
      {
        sourceId: 'https://independent.example/article',
        title: 'Independent',
        url: 'https://independent.example/article',
        contentDigest: digestB,
      },
    ])

    expect(groups).toHaveLength(2)
    expect(groups.map((group) => group.length)).toEqual([2, 1])
  })

  it('does not merge distinct pages that only share a domain', () => {
    const merged = mergeToolResultSources([
      {
        sourceId: 'source:a',
        title: 'Alpha',
        url: 'https://example.com/a',
      },
      {
        sourceId: 'source:b',
        title: 'Beta',
        url: 'https://example.com/b',
      },
    ])

    expect(merged).toHaveLength(2)
    expect(merged.map((source) => source.sourceId)).toEqual(['source:a', 'source:b'])
  })
})
