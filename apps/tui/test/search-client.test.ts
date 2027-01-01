import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BochaClient,
  DuckDuckGoClient,
  TavilyClient,
} from '@crawler-agent/tools-websearch/index.js'
import { createTuiSearchClient } from '../src/search-client.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('TUI search client assembly', () => {
  it('uses only DuckDuckGo when no real search key is configured', () => {
    const client = createTuiSearchClient({})
    expect(client).toBeInstanceOf(DuckDuckGoClient)
  })

  it('uses Tavily without DuckDuckGo when only Tavily is configured', () => {
    const client = createTuiSearchClient({ TAVILY_API_KEY: 'tavily-secret' })
    expect(client).toBeInstanceOf(TavilyClient)
    expect(client).not.toBeInstanceOf(DuckDuckGoClient)
  })

  it('uses Bocha without DuckDuckGo when only Bocha is configured', () => {
    const client = createTuiSearchClient({ BOCHA_API_KEY: 'bocha-secret' })
    expect(client).toBeInstanceOf(BochaClient)
    expect(client).not.toBeInstanceOf(DuckDuckGoClient)
  })

  it('orders real backends as Bocha then Tavily and falls through empty Bocha results', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | RequestInfo) => {
        const url = String(input)
        urls.push(url)
        if (url === 'https://api.bochaai.com/v1/web-search') {
          return jsonResponse({ data: { webPages: { value: [] } } })
        }
        if (url === 'https://api.tavily.com/search') {
          return jsonResponse({
            results: [{ title: 'Tavily result', url: 'https://tavily.example/', content: 'ok' }],
          })
        }
        throw new Error(`unexpected search URL: ${url}`)
      }),
    )
    const client = createTuiSearchClient({
      BOCHA_API_KEY: 'bocha-secret',
      TAVILY_API_KEY: 'tavily-secret',
    })

    const output = await client.search({ query: 'fallback order' })

    expect(urls).toEqual(['https://api.bochaai.com/v1/web-search', 'https://api.tavily.com/search'])
    expect(output.results).toEqual([
      expect.objectContaining({ provider: 'tavily', title: 'Tavily result' }),
    ])
  })

  it('keeps API keys out of serializable state and error output', async () => {
    const client = createTuiSearchClient({
      BOCHA_API_KEY: 'bocha-secret',
      TAVILY_API_KEY: 'tavily-secret',
    })
    expect(JSON.stringify(client)).not.toContain('bocha-secret')
    expect(JSON.stringify(client)).not.toContain('tavily-secret')

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | RequestInfo) => {
        const url = String(input)
        if (url.includes('bocha')) {
          throw new Error('transport rejected bocha-secret')
        }
        throw new Error('transport rejected tavily-secret')
      }),
    )

    const output = await client.search({ query: 'leak check' })
    const serialized = JSON.stringify(output)
    expect(serialized).not.toContain('bocha-secret')
    expect(serialized).not.toContain('tavily-secret')

    const tavilyOnly = createTuiSearchClient({ TAVILY_API_KEY: 'tavily-only-secret' })
    let message = ''
    try {
      await tavilyOnly.search({ query: 'leak check error' })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).not.toContain('tavily-only-secret')
  })
})
