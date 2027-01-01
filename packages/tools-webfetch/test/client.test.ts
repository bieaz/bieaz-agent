import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinnedLookup, WebFetchClient } from '../src/client.js'
import { WebFetchError } from '../src/errors.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function htmlResponse(body: string, init: ResponseInit = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    ...init,
  })
}

describe('WebFetchClient', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('fetches a page and extracts metadata', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        htmlResponse(
          `<!doctype html><html><head><title>Hello</title><meta name="description" content="A page"><meta property="og:title" content="OG Hello"></head><body>content</body></html>`,
        ),
      )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    const page = await client.fetchPage({ url: 'https://example.com/' })

    expect(page.finalUrl).toBe('https://example.com/')
    expect(page.status).toBe(200)
    expect(page.title).toBe('Hello')
    expect(page.description).toBe('A page')
    expect(page.ogTitle).toBe('OG Hello')
    expect(page.redirects).toEqual([])
    expect(page.body).toContain('content')
  })

  it('resolves the hostname once and gives fetch a pinned dispatcher', async () => {
    const resolveHostname = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse('<title>Pinned</title>'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname })

    await client.fetchPage({ url: 'https://example.com/' })

    expect(resolveHostname).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0]?.[1]).toHaveProperty('dispatcher')
  })

  it('follows redirects and records the chain', async () => {
    const resolveHostname = vi.fn(publicDns)
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: '/final' },
        }),
      )
      .mockResolvedValueOnce(
        htmlResponse('<title>Final</title>', {
          headers: { 'content-type': 'text/html' },
        }),
      )
    const client = new WebFetchClient({ fetchImpl, resolveHostname, maxRedirects: 3 })

    const page = await client.fetchPage({ url: 'https://example.com/start' })

    expect(page.finalUrl).toBe('https://example.com/final')
    expect(page.redirects).toEqual(['https://example.com/start'])
    expect(page.status).toBe(200)
    expect(resolveHostname).toHaveBeenCalledTimes(2)
  })

  it('shares the timeout budget across redirects', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const fetchImpl = vi.fn(async (_input: unknown, init?: { readonly signal?: AbortSignal }) => {
      attempts++
      if (attempts === 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 4))
        return new Response(null, {
          status: 302,
          headers: { location: '/final' },
        })
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted.', 'AbortError')),
          { once: true },
        )
      })
    })
    const client = new WebFetchClient({
      fetchImpl,
      resolveHostname: publicDns,
      timeoutMs: 5,
    })
    let outcome: unknown
    const promise = client.fetchPage({ url: 'https://example.com/start' }).then(
      () => {
        outcome = 'resolved'
      },
      (error: unknown) => {
        outcome = error
      },
    )

    await vi.advanceTimersByTimeAsync(5)

    expect(outcome).toBeInstanceOf(WebFetchError)
    expect(outcome).toMatchObject({ code: 'timeout' })
    expect(attempts).toBe(2)
    await promise
  })

  it('times out while DNS resolution is pending', async () => {
    vi.useFakeTimers()
    const resolveHostname = vi.fn(
      () => new Promise<readonly { address: string; family: number }[]>(() => undefined),
    )
    const client = new WebFetchClient({
      resolveHostname,
      timeoutMs: 5,
    })
    let outcome: unknown = 'pending'

    void client.fetchPage({ url: 'https://example.com/' }).then(
      () => {
        outcome = 'resolved'
      },
      (error: unknown) => {
        outcome = error
      },
    )

    await vi.advanceTimersByTimeAsync(10)

    expect(outcome).toBeInstanceOf(WebFetchError)
    expect(outcome).toMatchObject({ code: 'timeout' })
  })

  it('uses a 15 second default timeout and aborts the fetch', async () => {
    vi.useFakeTimers()
    let observedSignal: AbortSignal | undefined
    const fetchImpl = vi.fn(
      (_input: unknown, init?: { readonly signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init?.signal
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('The operation was aborted.', 'AbortError')),
            { once: true },
          )
        }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    let outcome: unknown = 'pending'
    const promise = client.fetchPage({ url: 'https://example.com/' }).then(
      () => {
        outcome = 'resolved'
      },
      (error: unknown) => {
        outcome = error
      },
    )

    await vi.advanceTimersByTimeAsync(14_999)
    expect(outcome).toBe('pending')

    await vi.advanceTimersByTimeAsync(1)
    expect(outcome).toBeInstanceOf(WebFetchError)
    expect(outcome).toMatchObject({ code: 'timeout' })
    expect(observedSignal?.aborted).toBe(true)
    await promise
  })

  it('runs the request guard before DNS on every redirect hop', async () => {
    const resolveHostname = vi.fn(publicDns)
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://other.example/final' },
        }),
      )
      .mockResolvedValueOnce(htmlResponse('<title>Final</title>'))
    const guardedHosts: string[] = []
    const client = new WebFetchClient({ fetchImpl, resolveHostname })

    await expect(
      client.fetchPage({
        url: 'https://example.com/start',
        requestGuard(url) {
          guardedHosts.push(url.hostname)
          if (url.hostname === 'other.example') {
            throw new Error('redirect blocked by policy')
          }
        },
      }),
    ).rejects.toThrow('redirect blocked by policy')

    expect(guardedHosts).toEqual(['example.com', 'other.example'])
    expect(resolveHostname).toHaveBeenCalledTimes(1)
    expect(resolveHostname).toHaveBeenCalledWith('example.com')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects too many redirects', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: '/next' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, maxRedirects: 1 })

    await expect(client.fetchPage({ url: 'https://example.com/start' })).rejects.toThrow(
      'too many redirects: 1',
    )
  })

  it('cancels a redirect response body when the location header is missing', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('redirect body'))
      },
      cancel() {
        cancelled = true
      },
    })
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 302,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    await expect(client.fetchPage({ url: 'https://example.com/start' })).rejects.toThrow(
      'redirect response missing location header',
    )
    expect(cancelled).toBe(true)
  })

  it('rejects oversized responses before reading the body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response('x'.repeat(2000), {
        status: 200,
        headers: { 'content-type': 'text/html', 'content-length': '2000' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, maxBytes: 100 })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'response exceeds size limit: 2000 bytes',
    )
  })

  it('cancels a streaming response when it exceeds the limit without content-length', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(101)))
        controller.enqueue(new TextEncoder().encode('y'.repeat(1)))
        controller.close()
      },
      cancel() {
        cancelled = true
      },
    })
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, maxBytes: 100 })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'response exceeds size limit: 101 bytes',
    )
    expect(cancelled).toBe(true)
  })

  it('reports the size limit when stream cancellation fails', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(101)))
      },
      cancel() {
        throw new Error('cancel failed')
      },
    })
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, maxBytes: 100 })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'response exceeds size limit: 101 bytes',
    )
  })

  it('rejects unsupported content types', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response('binary', {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'unsupported content type: application/octet-stream',
    )
  })

  it('times out slow requests', async () => {
    const fetchImpl = vi.fn().mockImplementation(
      (_input: unknown, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(htmlResponse('<title>late</title>')), 50)
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, timeoutMs: 1 })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'request timed out after 1ms',
    )
  })

  it('times out while reading the response body', async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementation((_input: unknown, init?: { signal?: AbortSignal }) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            init?.signal?.addEventListener(
              'abort',
              () => controller.error(new DOMException('The operation was aborted.', 'AbortError')),
              { once: true },
            )
          },
          pull() {
            return new Promise<void>(() => undefined)
          },
        })
        return Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
        )
      })
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, timeoutMs: 5 })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'request timed out after 5ms',
    )
  }, 1000)

  it('cancels the body when timeout fires before body reading starts', async () => {
    let cancelled = false
    const fetchImpl = vi
      .fn()
      .mockImplementation(async (_input: unknown, init?: { signal?: AbortSignal }) => {
        await new Promise<void>((resolve) => {
          if (init?.signal?.aborted) {
            resolve()
            return
          }
          init?.signal?.addEventListener('abort', () => resolve(), { once: true })
        })
        const body = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise<void>(() => undefined)
          },
          cancel() {
            cancelled = true
          },
        })
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      })
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, timeoutMs: 5 })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'request timed out after 5ms',
    )
    expect(cancelled).toBe(true)
  }, 1000)

  it('enforces a hard deadline for hanging fetch implementations that ignore abort', async () => {
    let abortObserved = false
    let closeCalled = false
    const fetchImpl = vi.fn(
      (
        _input: URL,
        init?: RequestInit & { dispatcher?: { close(): Promise<void> } },
      ): Promise<Response> => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            abortObserved = true
          },
          { once: true },
        )
        const dispatcher = init?.dispatcher
        if (dispatcher !== undefined) {
          vi.spyOn(dispatcher, 'close').mockImplementation(() => {
            closeCalled = true
            return new Promise<void>(() => undefined)
          })
        }
        return new Promise<Response>(() => undefined)
      },
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const started = performance.now()

    const error = await captureError(
      client.fetchPage({ url: 'https://example.com/hangs', timeoutMs: 20 }),
    )

    expect(performance.now() - started).toBeLessThan(300)
    expect(error).toMatchObject({
      code: 'timeout',
      diagnostics: {
        status: 'timeout',
        errorCode: 'timeout',
        failureKind: 'transient',
        retryable: true,
        actionHint: expect.any(String),
      },
    })
    expect(abortObserved).toBe(true)
    expect(closeCalled).toBe(true)
  }, 1000)

  it('enforces a hard deadline while reading a hanging response body', async () => {
    let cancelCalled = false
    const hangingResponse = {
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      body: {
        getReader() {
          return {
            read: () => new Promise<never>(() => undefined),
            cancel: () => {
              cancelCalled = true
              return new Promise<void>(() => undefined)
            },
          }
        },
      },
    } as unknown as Response
    const fetchImpl = vi.fn().mockResolvedValue(hangingResponse)
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    const error = await captureError(
      client.fetchPage({ url: 'https://example.com/slow-body', timeoutMs: 20 }),
    )

    expect(error).toMatchObject({
      code: 'timeout',
      diagnostics: {
        status: 'timeout',
        errorCode: 'timeout',
        failureKind: 'transient',
        retryable: true,
        actionHint: expect.any(String),
      },
    })
    expect(cancelCalled).toBe(true)
  }, 1000)

  it('records safe page diagnostics and separates raw, parsed, link, and artifact fields', async () => {
    const body =
      '<!doctype html><html><head><title>Structured</title></head><body><a href="/next">Next</a><p>Readable text</p></body></html>'
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': 'session=secret',
          authorization: 'Bearer secret',
        },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    const page = await client.fetchPage({ url: 'https://example.com/start' })

    expect(page).toMatchObject({
      body,
      html: body,
      text: expect.stringContaining('Readable text'),
      links: [{ text: 'Next', href: 'https://example.com/next' }],
      artifactRef: expect.stringMatching(/^webfetch:sha256:/),
      diagnostics: {
        status: 'succeeded',
        statusCode: 200,
        redirectCount: 0,
        rawBytes: Buffer.byteLength(body),
        parseInputBytes: Buffer.byteLength(body),
        parsedBytes: expect.any(Number),
        timings: {
          stages: expect.arrayContaining([
            expect.objectContaining({ stage: 'dns' }),
            expect.objectContaining({ stage: 'connect' }),
            expect.objectContaining({ stage: 'ttfb' }),
            expect.objectContaining({ stage: 'download' }),
            expect.objectContaining({ stage: 'parse' }),
          ]),
          totalMs: expect.any(Number),
        },
      },
    })
    expect(JSON.stringify(page)).not.toContain('session=secret')
    expect(JSON.stringify(page)).not.toContain('Bearer secret')
  })

  it('classifies HTTP errors and empty bodies in diagnostics', async () => {
    const notFound = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('missing', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        }),
      ),
      resolveHostname: publicDns,
    })
    const empty = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      ),
      resolveHostname: publicDns,
    })

    await expect(notFound.fetchPage({ url: 'https://example.com/missing' })).resolves.toMatchObject(
      {
        diagnostics: { status: 'http-error', errorCode: 'http-error', statusCode: 404 },
      },
    )
    await expect(empty.fetchPage({ url: 'https://example.com/empty' })).resolves.toMatchObject({
      diagnostics: { status: 'empty-body', errorCode: 'empty-body', rawBytes: 0 },
    })
  })

  it('adds redirect count and timing diagnostics to the final page', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: '/final' },
        }),
      )
      .mockResolvedValueOnce(htmlResponse('<title>Final</title>'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    const page = await client.fetchPage({ url: 'https://example.com/start' })

    expect(page.diagnostics).toMatchObject({
      status: 'succeeded',
      redirectCount: 1,
      timings: {
        stages: expect.arrayContaining([expect.objectContaining({ stage: 'dns' })]),
      },
    })
  })

  it('records safe response metadata and redirect hops without exposing sensitive headers', async () => {
    const body =
      '<html><head><link rel="canonical" href="https://example.com/final"></head><body>ok</body></html>'
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('', {
          status: 301,
          headers: { location: 'https://example.com/final' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(body, {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-language': 'zh-CN',
            etag: '"v1"',
            'last-modified': 'Sat, 01 Jan 2022 00:00:00 GMT',
            vary: 'Accept-Language, Accept-Encoding',
            'set-cookie': 'secret=1',
          },
        }),
      )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    const page = await client.fetchPage({ url: 'https://example.com/start' })

    expect(page.redirectHops).toEqual([{ status: 301, location: 'https://example.com/final' }])
    expect(page.responseMetadata).toMatchObject({
      contentType: 'text/html; charset=utf-8',
      contentLanguage: 'zh-CN',
      etag: '"v1"',
      lastModified: 'Sat, 01 Jan 2022 00:00:00 GMT',
      vary: ['Accept-Language', 'Accept-Encoding'],
      canonical: 'https://example.com/final',
    })
    const serialized = JSON.stringify({
      redirectHops: page.redirectHops,
      responseMetadata: page.responseMetadata,
    })
    expect(serialized).not.toContain('secret')
    expect(serialized).not.toContain('set-cookie')
  })

  it('attaches safe timeout diagnostics to fetch errors', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockImplementation(
        (_input: unknown, init?: { signal?: AbortSignal }) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ),
      resolveHostname: publicDns,
      timeoutMs: 1,
    })

    const error = await captureError(client.fetchPage({ url: 'https://example.com/' }))

    expect(error).toMatchObject({
      code: 'timeout',
      diagnostics: {
        status: 'timeout',
        errorCode: 'timeout',
        redirectCount: 0,
        rawBytes: 0,
        timings: {
          stages: expect.arrayContaining([
            expect.objectContaining({ stage: 'dns' }),
            expect.objectContaining({ stage: 'ttfb' }),
          ]),
        },
      },
    })
    expect(JSON.stringify(error.diagnostics)).not.toContain('Bearer')
  })

  it('classifies invalid URLs', async () => {
    const client = new WebFetchClient({ resolveHostname: publicDns })
    const error = await captureError(client.fetchPage({ url: '   ' }))

    expect(error).toBeInstanceOf(WebFetchError)
    expect(error).toMatchObject({ code: 'invalid-url', message: 'url must not be blank' })
  })

  it('classifies unsafe DNS results', async () => {
    const client = new WebFetchClient({
      resolveHostname: async () => [{ address: '127.0.0.1', family: 4 }],
    })
    const error = await captureError(client.fetchPage({ url: 'https://example.com/' }))

    expect(error).toMatchObject({ code: 'unsafe-address' })
  })

  it('classifies fetch failures as network errors', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('socket closed')),
      resolveHostname: publicDns,
    })
    const error = await captureError(client.fetchPage({ url: 'https://example.com/' }))

    expect(error).toMatchObject({ code: 'network-error', message: 'socket closed' })
  })

  it('classifies request timeouts', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockImplementation(
        (_input: unknown, init?: { signal?: AbortSignal }) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ),
      resolveHostname: publicDns,
      timeoutMs: 1,
    })
    const error = await captureError(client.fetchPage({ url: 'https://example.com/' }))

    expect(error).toMatchObject({ code: 'timeout' })
  })

  it('classifies unsupported content types', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('binary', {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      ),
      resolveHostname: publicDns,
    })
    const error = await captureError(client.fetchPage({ url: 'https://example.com/' }))

    expect(error).toMatchObject({ code: 'unsupported-content-type' })
  })

  it('classifies oversized responses', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('x'.repeat(101), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      ),
      resolveHostname: publicDns,
      maxBytes: 100,
    })
    const error = await captureError(client.fetchPage({ url: 'https://example.com/' }))

    expect(error).toMatchObject({ code: 'response-too-large' })
  })

  it('classifies redirect failures', async () => {
    const tooMany = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: '/next' },
        }),
      ),
      resolveHostname: publicDns,
      maxRedirects: 0,
    })
    const missingLocation = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 302 })),
      resolveHostname: publicDns,
    })

    await expect(
      captureError(tooMany.fetchPage({ url: 'https://example.com/start' })),
    ).resolves.toMatchObject({ code: 'too-many-redirects' })
    await expect(
      captureError(missingLocation.fetchPage({ url: 'https://example.com/start' })),
    ).resolves.toMatchObject({ code: 'redirect-missing-location' })
  })
})

describe('pinned lookup', () => {
  it('returns only the validated address in all and single-result modes', async () => {
    const address = { address: '93.184.216.34', family: 4 }
    const lookup = createPinnedLookup(address)

    await expect(invokeLookup(lookup, { all: true })).resolves.toEqual([address])
    await expect(invokeLookup(lookup, {})).resolves.toEqual(address)
  })
})

function invokeLookup(
  lookup: ReturnType<typeof createPinnedLookup>,
  options: { all?: boolean },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    lookup('example.com', options, (error, result, family) => {
      if (error) {
        reject(error)
        return
      }
      resolve(Array.isArray(result) ? result : { address: result, family })
    })
  })
}

async function captureError(promise: Promise<unknown>): Promise<WebFetchError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof WebFetchError) {
      return error
    }
    throw error
  }
  throw new Error('expected operation to reject')
}
