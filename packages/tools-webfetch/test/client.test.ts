import { describe, expect, it, vi } from 'vitest'
import { WebFetchClient } from '../src/client.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function htmlResponse(body: string, init: ResponseInit = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    ...init,
  })
}

describe('WebFetchClient', () => {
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

  it('follows redirects and records the chain', async () => {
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
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns, maxRedirects: 3 })

    const page = await client.fetchPage({ url: 'https://example.com/start' })

    expect(page.finalUrl).toBe('https://example.com/final')
    expect(page.redirects).toEqual(['https://example.com/start'])
    expect(page.status).toBe(200)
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

  it('rejects unsupported content types', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })

    await expect(client.fetchPage({ url: 'https://example.com/' })).rejects.toThrow(
      'unsupported content type: application/json',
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
})
