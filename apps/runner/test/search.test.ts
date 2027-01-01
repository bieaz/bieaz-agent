import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BochaClient,
  DuckDuckGoClient,
  MultiWebSearchClient,
  TavilyClient,
} from '@crawler-agent/tools-websearch/index.js'
import { createRunnerSearchClient } from '../src/search.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Runner search assembly', () => {
  it('uses the shared Bocha -> Tavily policy and never adds DuckDuckGo when keys exist', async () => {
    const urls: string[] = []
    const client = createRunnerSearchClient(
      { BOCHA_API_KEY: 'bocha-secret', TAVILY_API_KEY: 'tavily-secret' },
      {
        fetchImpl: async (input) => {
          const url = String(input)
          urls.push(url)
          if (url === 'https://api.bochaai.com/v1/web-search') {
            return jsonResponse({ data: { webPages: { value: [] } } })
          }
          return jsonResponse({
            results: [{ title: 'Tavily result', url: 'https://tavily.example/', content: 'ok' }],
          })
        },
      },
    )

    expect(client).toBeInstanceOf(MultiWebSearchClient)
    const output = await client.search({ query: 'runner fallback' })

    expect(urls).toEqual(['https://api.bochaai.com/v1/web-search', 'https://api.tavily.com/search'])
    expect(output.results).toEqual([
      expect.objectContaining({ provider: 'tavily', title: 'Tavily result' }),
    ])
  })

  it('uses only the single configured real backend', () => {
    expect(createRunnerSearchClient({ BOCHA_API_KEY: 'bocha-secret' })).toBeInstanceOf(BochaClient)
    expect(createRunnerSearchClient({ TAVILY_API_KEY: 'tavily-secret' })).toBeInstanceOf(
      TavilyClient,
    )
    expect(createRunnerSearchClient({})).toBeInstanceOf(DuckDuckGoClient)
  })

  it('passes a 15 second input timeout through without the old 5 second Runner cap', async () => {
    vi.useFakeTimers()
    let bochaSignal: AbortSignal | undefined
    let releaseBocha!: (response: Response) => void
    const pendingBocha = new Promise<Response>((resolve) => {
      releaseBocha = resolve
    })
    const client = createRunnerSearchClient(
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

    const pending = client.search({ query: 'runner timeout', timeoutMs: 15_000 })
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

  it('preserves min(input, backend) timeout semantics in MultiWebSearchClient', async () => {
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

    await client.search({ query: 'long input', timeoutMs: 15_000 })
    await client.search({ query: 'short input', timeoutMs: 4_000 })

    expect(capturedTimeouts).toEqual([5_000, 4_000])
  })
})
