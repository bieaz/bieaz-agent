import { describe, expect, it, vi } from 'vitest'
import { BochaClient } from '../src/index.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function bochaResponse(value: readonly Record<string, unknown>[]): unknown {
  return { code: 200, data: { webPages: { value } } }
}

function parseBody(init: RequestInit | undefined): Record<string, unknown> {
  return JSON.parse(String(init?.body)) as Record<string, unknown>
}

describe('Bocha web search client', () => {
  it('posts a Bocha web-search request and maps summary before snippet', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        bochaResponse([
          {
            name: 'First result',
            url: 'https://first.example/article',
            summary: 'Summary wins',
            snippet: 'Fallback snippet',
          },
          {
            name: 'Second result',
            url: 'https://second.example/article',
            snippet: 'Snippet only',
          },
          {
            name: 'Third result',
            url: 'https://third.example/article',
            summary: '',
            snippet: 'Empty summary falls back',
          },
        ]),
      ),
    )
    const client = new BochaClient({
      apiKey: 'bocha-secret',
      baseUrl: 'https://bocha.test/v1/web-search',
      fetchImpl,
    })

    const output = await client.search({ query: 'topic', maxResults: 3 })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(String(url)).toBe('https://bocha.test/v1/web-search')
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe('Bearer bocha-secret')
    expect(headers.get('content-type')).toBe('application/json')
    expect(parseBody(init)).toEqual({
      query: 'topic',
      summary: true,
      count: 3,
      page: 1,
    })
    expect(output).toEqual({
      provider: 'bocha',
      query: 'topic',
      results: [
        {
          title: 'First result',
          url: 'https://first.example/article',
          snippet: 'Summary wins',
        },
        {
          title: 'Second result',
          url: 'https://second.example/article',
          snippet: 'Snippet only',
        },
        {
          title: 'Third result',
          url: 'https://third.example/article',
          snippet: 'Empty summary falls back',
        },
      ],
    })
  })

  it.each([408, 429, 500, 503])(
    'retries transient HTTP %i once before succeeding',
    async (status) => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({}, status))
        .mockResolvedValueOnce(
          jsonResponse(
            bochaResponse([{ name: 'Recovered', url: 'https://example.com/ok', snippet: 'ok' }]),
          ),
        )
      const client = new BochaClient({ apiKey: 'bocha-secret', fetchImpl })

      const output = await client.search({ query: 'retry' })

      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect(output.results[0]?.url).toBe('https://example.com/ok')
    },
  )

  it('stops after one retry when transient HTTP failures persist', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 500))
    const client = new BochaClient({ apiKey: 'bocha-secret', fetchImpl })

    await expect(client.search({ query: 'retry' })).rejects.toThrow(/HTTP 500/)

    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([400, 401, 403])('does not retry non-transient HTTP %i responses', async (status) => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, status))
    const client = new BochaClient({ apiKey: 'bocha-secret', fetchImpl })

    await expect(client.search({ query: 'fail' })).rejects.toThrow(new RegExp(`HTTP ${status}`))

    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('retries one transient network failure', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(
        jsonResponse(
          bochaResponse([{ name: 'Recovered', url: 'https://example.com/ok', snippet: 'ok' }]),
        ),
      )
    const client = new BochaClient({ apiKey: 'bocha-secret', fetchImpl })

    const output = await client.search({ query: 'network' })

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(output.results[0]?.title).toBe('Recovered')
  })

  it('aborts the in-flight request on external cancellation without retrying', async () => {
    const controller = new AbortController()
    let observedSignal: AbortSignal | undefined
    const fetchImpl = vi.fn(
      (_input: URL | RequestInfo, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init?.signal ?? undefined
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    const client = new BochaClient({ apiKey: 'bocha-secret', fetchImpl })

    const pending = client.search({ query: 'cancel', signal: controller.signal })
    controller.abort()

    await expect(pending).rejects.toThrow(/abort|cancel/i)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(observedSignal?.aborted).toBe(true)
  })

  it('aborts the in-flight request when the configured timeout expires', async () => {
    let observedSignal: AbortSignal | undefined
    const fetchImpl = vi.fn(
      (_input: URL | RequestInfo, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init?.signal ?? undefined
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    const client = new BochaClient({ apiKey: 'bocha-secret', fetchImpl, timeoutMs: 5 })

    await expect(client.search({ query: 'slow' })).rejects.toThrow(/timed out/i)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(observedSignal?.aborted).toBe(true)
  })

  it('does not serialize the API key from client state', () => {
    const client = new BochaClient({ apiKey: 'bocha-secret' })
    expect(JSON.stringify(client)).not.toContain('bocha-secret')
  })

  it('redacts the API key from thrown errors and their causes', async () => {
    const client = new BochaClient({
      apiKey: 'bocha-secret',
      fetchImpl: async () => {
        throw new Error('upstream rejected bocha-secret')
      },
    })

    let error: unknown
    try {
      await client.search({ query: 'redact' })
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain('bocha-secret')
    expect(String((error as Error).cause)).not.toContain('bocha-secret')
  })
})
