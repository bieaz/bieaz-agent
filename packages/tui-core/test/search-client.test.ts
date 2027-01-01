import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BochaClient,
  DuckDuckGoClient,
  MultiWebSearchClient,
  TavilyClient,
} from '@crawler-agent/tools-websearch/index.js'
import { createEnvSearchClient } from '../src/search-client.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('environment search client assembly', () => {
  it.each([
    [{}, DuckDuckGoClient],
    [{ TAVILY_API_KEY: 'tavily-secret' }, TavilyClient],
    [{ BOCHA_API_KEY: 'bocha-secret' }, BochaClient],
    [{ BOCHA_API_KEY: 'bocha-secret', TAVILY_API_KEY: 'tavily-secret' }, MultiWebSearchClient],
  ])(
    'selects the configured real backends and falls back to DuckDuckGo only without keys',
    (env, expected) => {
      const client = createEnvSearchClient(env)
      expect(client).toBeInstanceOf(expected)
      if (expected !== DuckDuckGoClient) {
        expect(client).not.toBeInstanceOf(DuckDuckGoClient)
      }
    },
  )

  it('tries Bocha first and falls through to Tavily when Bocha fails', async () => {
    const urls: string[] = []
    const client = createEnvSearchClient(
      { BOCHA_API_KEY: 'bocha-secret', TAVILY_API_KEY: 'tavily-secret' },
      {
        fetchImpl: async (input) => {
          const url = String(input)
          urls.push(url)
          if (url === 'https://api.bochaai.com/v1/web-search') {
            return jsonResponse({ error: 'unauthorized' }, 401)
          }
          return jsonResponse({
            results: [{ title: 'Tavily result', url: 'https://tavily.example/', content: 'ok' }],
          })
        },
      },
    )

    const output = await client.search({ query: 'fallback order' })

    expect(urls).toEqual(['https://api.bochaai.com/v1/web-search', 'https://api.tavily.com/search'])
    expect(output.results).toEqual([
      expect.objectContaining({ provider: 'tavily', title: 'Tavily result' }),
    ])
  })

  it('does not truncate a 15 second input timeout at the old 5 second backend cap', async () => {
    vi.useFakeTimers()
    let bochaSignal: AbortSignal | undefined
    let releaseBocha!: (response: Response) => void
    const pendingBocha = new Promise<Response>((resolve) => {
      releaseBocha = resolve
    })
    const client = createEnvSearchClient(
      { BOCHA_API_KEY: 'bocha-secret', TAVILY_API_KEY: 'tavily-secret' },
      {
        fetchImpl: (input, init) => {
          const url = String(input)
          if (url === 'https://api.bochaai.com/v1/web-search') {
            bochaSignal = init?.signal ?? undefined
            return pendingBocha
          }
          throw new Error(`unexpected URL: ${url}`)
        },
      },
    )

    const pending = client.search({ query: 'slow backend', timeoutMs: 15_000 })
    await vi.advanceTimersByTimeAsync(5_001)

    expect(bochaSignal?.aborted).toBe(false)

    releaseBocha(
      jsonResponse({
        data: {
          webPages: {
            value: [{ name: 'Bocha result', url: 'https://bocha.example/', summary: 'ok' }],
          },
        },
      }),
    )
    const output = await pending
    expect(output.results).toEqual([
      expect.objectContaining({ provider: 'bocha', title: 'Bocha result' }),
    ])
  })

  it('keeps the minimum of input and explicit backend timeouts', async () => {
    const capturedTimeouts: number[] = []
    const client = new MultiWebSearchClient({
      backends: [
        {
          name: 'primary',
          timeoutMs: 5_000,
          client: {
            async search(input) {
              capturedTimeouts.push(input.timeoutMs ?? -1)
              return { provider: 'primary', query: input.query, results: [] }
            },
          },
        },
      ],
      mode: 'fallback',
    })

    await client.search({ query: 'longer input', timeoutMs: 15_000 })
    await client.search({ query: 'shorter input', timeoutMs: 4_000 })

    expect(capturedTimeouts).toEqual([5_000, 4_000])
  })
})
