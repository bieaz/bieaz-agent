import { describe, expect, it, vi } from 'vitest'
import { createToolRunState, resolveRunBudget } from '@crawler-agent/core/index.js'
import { WebFetchClient, WebFetchError, createFetchPageTool } from '../src/index.js'
import { createFirecrawlFallback } from '../src/firecrawl-fallback.js'
import { PageSnapshotCache } from '../src/page-snapshot.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

function firecrawlResponse(markdown: string): Response {
  return new Response(
    JSON.stringify({ success: true, data: { markdown, metadata: { title: 'Rendered' } } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

const SHELL_HTML =
  '<html><body><div id="app"></div><noscript>Enable JavaScript to view this page.</noscript><script>load()</script></body></html>'
const GOOD_HTML = '<html><body><main><p>real content</p></main></body></html>'

function setup(fetchImpl: ReturnType<typeof vi.fn>, firecrawlImpl: ReturnType<typeof vi.fn>) {
  const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
  const fallback = createFirecrawlFallback({ apiKey: 'fc-test', fetchImpl: firecrawlImpl })
  const tool = createFetchPageTool(client, {
    snapshotCache: new PageSnapshotCache(),
    renderFallback: fallback,
  })
  const runState = createToolRunState(resolveRunBudget('balanced'))
  const context = { signal: new AbortController().signal, timeoutMs: 5000, runState }
  return { tool, context }
}

describe('fetch_page firecrawl render fallback', () => {
  it('falls back to firecrawl for an empty JS shell and marks the result', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(SHELL_HTML))
    const firecrawlImpl = vi
      .fn()
      .mockResolvedValue(firecrawlResponse('# Notices\n- notice alpha 2024-09-24'))
    const { tool, context } = setup(fetchImpl, firecrawlImpl)

    const result = await tool.execute({ url: 'https://example.com/list' }, context)
    const payload = JSON.parse(result.content) as Record<string, unknown>

    expect(firecrawlImpl).toHaveBeenCalledTimes(1)
    expect(result.content).toContain('notice alpha')
    expect(payload.renderFallback).toBe('firecrawl')
    expect(result.isError).not.toBe(true)
    expect(result.diagnostics?.renderFallback).toBe('firecrawl')
    // authorization header must carry the key, and the key must not leak into content
    const init = firecrawlImpl.mock.calls[0]?.[1] as RequestInit
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer fc-test')
    expect(result.content).not.toContain('fc-test')
  })

  it('does not call firecrawl for a healthy page', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(GOOD_HTML))
    const firecrawlImpl = vi.fn()
    const { tool, context } = setup(fetchImpl, firecrawlImpl)

    const result = await tool.execute({ url: 'https://example.com/good' }, context)

    expect(result.content).toContain('real content')
    expect(firecrawlImpl).not.toHaveBeenCalled()
  })

  it('behaves identically without a fallback configured', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(SHELL_HTML))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const tool = createFetchPageTool(client)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const result = await tool.execute(
      { url: 'https://example.com/shell' },
      { signal: new AbortController().signal, timeoutMs: 5000, runState },
    )

    expect(result.diagnostics?.renderFallback).toBeUndefined()
  })

  it('stops calling firecrawl after the per-run cap', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => htmlResponse(SHELL_HTML))
    const firecrawlImpl = vi.fn().mockImplementation(async () => firecrawlResponse('rendered text'))
    const { tool, context } = setup(fetchImpl, firecrawlImpl)

    const results = []
    for (let index = 0; index < 5; index++) {
      results.push(await tool.execute({ url: `https://example.com/page-${index}` }, context))
    }

    expect(firecrawlImpl).toHaveBeenCalledTimes(3)
    expect(results[0]?.diagnostics?.renderFallback).toBe('firecrawl')
    expect(results[1]?.diagnostics?.renderFallback).toBe('firecrawl')
    expect(results[2]?.diagnostics?.renderFallback).toBe('firecrawl')
    // beyond the cap the original shell snapshot is returned without fabrication
    expect(results[3]?.diagnostics?.renderFallback).toBeUndefined()
    expect(results[4]?.diagnostics?.renderFallback).toBeUndefined()
  })

  it('does not retry firecrawl for the same URL within a run', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(SHELL_HTML))
    const firecrawlImpl = vi.fn().mockResolvedValue(firecrawlResponse('rendered text'))
    const { tool, context } = setup(fetchImpl, firecrawlImpl)

    await tool.execute({ url: 'https://example.com/same' }, context)
    await tool.execute({ url: 'https://example.com/same?utm_source=x' }, context)

    expect(firecrawlImpl).toHaveBeenCalledTimes(1)
  })

  it('returns a failure result when firecrawl itself fails', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(SHELL_HTML))
    const firecrawlImpl = vi.fn().mockRejectedValue(new Error('firecrawl unavailable'))
    const { tool, context } = setup(fetchImpl, firecrawlImpl)

    const result = await tool.execute({ url: 'https://example.com/list' }, context)

    expect(result.diagnostics?.renderFallback).toBeUndefined()
    // original shell snapshot is returned; no fabricated success
    expect(result.content).not.toContain('rendered')
  })
})
