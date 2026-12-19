import { describe, expect, it, vi } from 'vitest'
import { WebFetchClient } from '../src/client.js'
import { detectContentKind, projectStructuredContent } from '../src/structured-content.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

describe('structured content detection and projection', () => {
  it('detects HTML, JSON, XML, CSV, and plain text content types', () => {
    expect(detectContentKind('text/html; charset=utf-8')).toBe('html')
    expect(detectContentKind('application/xhtml+xml')).toBe('html')
    expect(detectContentKind('application/json; charset=utf-8')).toBe('json')
    expect(detectContentKind('application/problem+json')).toBe('json')
    expect(detectContentKind('application/xml')).toBe('xml')
    expect(detectContentKind('text/xml; charset=utf-8')).toBe('xml')
    expect(detectContentKind('text/csv')).toBe('csv')
    expect(detectContentKind('text/plain; charset=utf-8')).toBe('text')
  })

  it('projects JSON into a bounded readable summary', () => {
    const projection = projectStructuredContent(
      'json',
      JSON.stringify({ version: 'v22.0.0', lts: 'Jod', files: ['linux-x64', 'darwin-arm64'] }),
    )

    expect(projection).toMatchObject({
      valid: true,
      kind: 'json',
      summary: {
        kind: 'json',
        rootType: 'object',
        keys: ['version', 'lts', 'files'],
      },
    })
    expect(projection.text).toContain('"version": "v22.0.0"')
  })

  it('reports invalid JSON as a structured parse failure', () => {
    const projection = projectStructuredContent('json', '{"version":')

    expect(projection.valid).toBe(false)
    expect(projection.parseError).toBeTruthy()
    expect(projection.text).toBe('')
  })

  it('projects XML, CSV, and text as bounded structured text without HTML parsing', () => {
    const xml = projectStructuredContent('xml', '<rss><item>One</item></rss>')
    expect(xml).toMatchObject({
      valid: true,
      kind: 'xml',
      summary: { kind: 'xml', rootTag: 'rss' },
    })
    expect(xml.text).toContain('<item>One</item>')

    const csv = projectStructuredContent('csv', 'name,count\nalpha,1\nbeta,2')
    expect(csv).toMatchObject({
      valid: true,
      kind: 'csv',
      summary: { kind: 'csv', lineCount: 3, header: 'name,count' },
    })

    const text = projectStructuredContent('text', 'line one\nline two')
    expect(text).toMatchObject({
      valid: true,
      kind: 'text',
      summary: { kind: 'text', lineCount: 2 },
    })
  })
})

describe('WebFetchClient structured content support', () => {
  it('fetches application/json without treating it as HTML', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ version: 'v22.0.0', lts: 'Jod' }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        }),
      ),
      resolveHostname: publicDns,
    })

    const page = await client.fetchPage({ url: 'https://nodejs.org/dist/index.json' })

    expect(page.contentKind).toBe('json')
    expect(page.structuredSummary).toMatchObject({
      kind: 'json',
      rootType: 'object',
      keys: ['version', 'lts'],
    })
    expect(page.text).toContain('v22.0.0')
    expect(page.links).toEqual([])
    expect(page.diagnostics?.contentKind).toBe('json')
    expect(page.diagnostics?.status).toBe('succeeded')
  })

  it('classifies HTTP 4xx as deterministic and 429/5xx as transient diagnostics', async () => {
    const notFound = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('missing', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        }),
      ),
      resolveHostname: publicDns,
    })
    const notFoundPage = await notFound.fetchPage({ url: 'https://example.com/missing' })
    expect(notFoundPage.diagnostics).toMatchObject({
      status: 'http-error',
      failureKind: 'deterministic',
      retryable: false,
      actionHint: expect.any(String),
    })

    const unavailable = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('busy', {
          status: 503,
          headers: { 'content-type': 'text/html' },
        }),
      ),
      resolveHostname: publicDns,
    })
    const unavailablePage = await unavailable.fetchPage({
      url: 'https://example.com/unavailable',
    })
    expect(unavailablePage.diagnostics).toMatchObject({
      status: 'http-error',
      failureKind: 'transient',
      retryable: true,
      actionHint: expect.any(String),
    })
  })

  it('still rejects genuinely unsupported content types with structured metadata', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('binary', {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      ),
      resolveHostname: publicDns,
    })

    await expect(client.fetchPage({ url: 'https://example.com/file.bin' })).rejects.toMatchObject({
      code: 'unsupported-content-type',
      diagnostics: expect.objectContaining({
        status: 'unsupported-content-type',
        failureKind: 'deterministic',
        retryable: false,
        actionHint: expect.any(String),
      }),
    })
  })
})
