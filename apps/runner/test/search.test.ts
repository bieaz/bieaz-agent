import { describe, expect, it } from 'vitest'
import { BingRssClient, FallbackWebSearchClient } from '../src/search.js'

const rss = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <title>Search results</title>
    <item>
      <title>Example &amp; result</title>
      <link>https://example.org/item/1</link>
      <description>Short &lt;b&gt;snippet&lt;/b&gt; for the first result.</description>
    </item>
    <item>
      <title>Second result</title>
      <link>https://example.org/item/2</link>
      <description><![CDATA[Second description]]></description>
    </item>
  </channel>
</rss>`

describe('Bing RSS search client', () => {
  it('parses RSS results and preserves the query, limit, and URL parameters', async () => {
    let requestedUrl: URL | undefined
    const client = new BingRssClient({
      fetchImpl: async (input) => {
        requestedUrl = new URL(String(input))
        return new Response(rss, {
          headers: { 'content-type': 'application/rss+xml' },
        })
      },
    })

    const output = await client.search({ query: 'crawler agent', maxResults: 1 })

    expect(requestedUrl?.hostname).toBe('www.bing.com')
    expect(requestedUrl?.searchParams.get('format')).toBe('rss')
    expect(requestedUrl?.searchParams.get('q')).toBe('crawler agent')
    expect(output).toEqual({
      provider: 'bing-rss',
      query: 'crawler agent',
      results: [
        {
          title: 'Example & result',
          url: 'https://example.org/item/1',
          snippet: 'Short <b>snippet</b> for the first result.',
        },
      ],
    })
  })

  it('fails clearly when Bing returns a non-success response', async () => {
    const client = new BingRssClient({
      fetchImpl: async () => new Response('limited', { status: 429 }),
    })

    await expect(client.search({ query: 'query' })).rejects.toThrow(
      'Bing RSS request failed: HTTP 429',
    )
  })
})

describe('Runner search fallback', () => {
  it('tries the next backend only when the previous backend returns no results', async () => {
    const calls: string[] = []
    const client = new FallbackWebSearchClient([
      {
        name: 'bing-rss',
        client: {
          async search(input) {
            calls.push('bing-rss')
            return { provider: 'bing-rss', query: input.query, results: [] }
          },
        },
      },
      {
        name: 'duckduckgo',
        client: {
          async search(input) {
            calls.push('duckduckgo')
            return {
              provider: 'duckduckgo',
              query: input.query,
              results: [{ title: 'Fallback', url: 'https://example.org/fallback' }],
            }
          },
        },
      },
    ])

    const output = await client.search({ query: 'fallback query' })

    expect(calls).toEqual(['bing-rss', 'duckduckgo'])
    expect(output.provider).toBe('duckduckgo')
    expect(output.results).toEqual([{ title: 'Fallback', url: 'https://example.org/fallback' }])
  })
})
