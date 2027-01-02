import { describe, expect, it, vi } from 'vitest'
import {
  createToolExecutor,
  createToolRegistry,
  createToolRunState,
  resolveRunBudget,
  toolRegistryToken,
  type ToolArtifactStore,
  type ToolExecutionOptions,
} from '@crawler-agent/core/index.js'
import { createContext, createEventDispatcher } from '@crawler-agent/runtime/index.js'
import {
  createExtractContentTool,
  createFetchPageTool,
  createParseLinksTool,
  extractContent,
  parseLinks,
  WebFetchError,
  WebFetchClient,
  webFetchPreset,
} from '../src/index.js'
import { PageSnapshotCache } from '../src/page-snapshot.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

const RICH_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>Deep research article</title>
    <meta name="description" content="A detailed description" />
    <script>const hidden = 'SHOULD_NOT_APPEAR'</script>
  </head>
  <body>
    <nav aria-label="Main navigation">
      <a href="/home">Home</a>
    </nav>
    <main>
      <article>
        <h1>Research title</h1>
        <h2>Method</h2>
        <p>中文正文 and English text with BODY-MARKER.</p>
        <table><tr><th>Metric</th><th>Value</th></tr><tr><td>Recall</td><td>97%</td></tr></table>
        <ul><li>List item alpha</li><li>List item beta</li></ul>
        <section id="footnotes"><h2>Footnotes</h2><p>Footnote marker FN-1.</p></section>
        <section id="appendix"><h2>Appendix</h2><p>Appendix marker APP-1.</p></section>
      </article>
    </main>
    <nav aria-label="Pagination"><a rel="next" href="/article?page=2">Next page</a></nav>
  </body>
</html>`

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

class MemoryArtifactStore implements ToolArtifactStore {
  readonly values = new Map<string, string>()

  async put(content: string) {
    const bytes = Buffer.byteLength(content, 'utf8')
    const ref = `.artifacts/sha256/test/artifact-${this.values.size + 1}.txt`
    this.values.set(ref, content)
    return {
      ref,
      bytes,
      estimatedTokens: Math.ceil(bytes / 4),
      status: 'created' as const,
      dedupeReason: 'new-content' as const,
    }
  }

  async get(ref: string): Promise<string> {
    const content = this.values.get(ref)
    if (content === undefined) {
      throw new Error(`missing artifact: ${ref}`)
    }
    return content
  }
}

function createFetchToolExecutor(
  client: WebFetchClient,
  options: {
    readonly snapshotCache?: PageSnapshotCache
    readonly maxTextBytes?: number
  } = {},
) {
  const registry = createToolRegistry()
  registry.register(createFetchPageTool(client, options))
  return createToolExecutor(registry)
}

describe('parseLinks', () => {
  it('parses links, resolves relative URLs, removes hash, and deduplicates', () => {
    const html = `
      <a href="/a#section">A</a>
      <a href="/a">A duplicate</a>
      <a href="https://example.com/b">B</a>
    `
    const links = parseLinks({ html, baseUrl: 'https://example.com/' })
    expect(links).toEqual([
      { text: 'A', href: 'https://example.com/a' },
      { text: 'B', href: 'https://example.com/b' },
    ])
  })

  it('rejects oversized HTML input', () => {
    expect(() => parseLinks({ html: 'x'.repeat(1_000_001) })).toThrow('html exceeds input limit')
  })
})

describe('extractContent', () => {
  it('extracts text without script and style content', () => {
    const html = `<html><head><style>body{}</style><script>alert(1)</script></head><body>Hello   world</body></html>`
    expect(extractContent({ html })).toBe('Hello world')
  })

  it('extracts selector text', () => {
    const html = `<div><p>First</p><p>Second</p></div>`
    expect(extractContent({ html, selector: 'p' })).toBe('First Second')
  })

  it('excludes script and style content when extracting a selector', () => {
    const html =
      '<main><script>SHOULD_NOT_APPEAR</script><style>.hiddenStyle{}</style><p>Visible text</p></main>'

    expect(extractContent({ html, selector: 'main' })).toBe('Visible text')
  })
})

describe('webfetch tools', () => {
  it('registers all tools through the preset', async () => {
    const client = new WebFetchClient({ resolveHostname: publicDns })
    const registry = createToolRegistry()
    await webFetchPreset({ client }).install({
      set: () => undefined,
      get: () => registry,
      require: () => registry,
      has: () => true,
      events: { emit: async () => undefined },
    })

    expect(registry.get('fetch_page')).toBeDefined()
    expect(registry.get('parse_links')).toBeDefined()
    expect(registry.get('extract_content')).toBeDefined()
  })

  it('parse_links tool returns structured links', async () => {
    const executor = createToolExecutor(createToolRegistry())
    const registry = createToolRegistry()
    registry.register(createParseLinksTool())
    const result = await createToolExecutor(registry).execute({
      id: 'links',
      name: 'parse_links',
      arguments: { html: '<a href="/x">X</a>', baseUrl: 'https://example.com/' },
    })
    expect(result.result.isError).toBeUndefined()
    expect(result.result.content).toContain('https://example.com/x')
  })

  it('extract_content tool returns structured text', async () => {
    const registry = createToolRegistry()
    registry.register(createExtractContentTool())
    const result = await createToolExecutor(registry).execute({
      id: 'extract',
      name: 'extract_content',
      arguments: { html: '<p>Hello</p>' },
    })
    expect(result.result.content).toBe('Hello')
  })

  it('keeps the extract_content tool definition within the fixed schema budget', () => {
    const tool = createExtractContentTool()
    const bytes = Buffer.byteLength(
      JSON.stringify({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      }),
      'utf8',
    )

    expect(bytes).toBeLessThanOrEqual(1_800)
  })

  it('uses profile maxExtractBytes for extract_content defaults and explicit caps', async () => {
    const raw = JSON.stringify({ text: 'x'.repeat(20_000) })
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(raw, {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        }),
      ),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    registry.register(createExtractContentTool(cache))
    const executor = createToolExecutor(registry)
    const fetched = await executor.execute({
      id: 'fetch-extract-budget',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/large-text.json' },
    })
    const snapshotId = String(
      (JSON.parse(fetched.result.content) as Record<string, unknown>).snapshotId,
    )

    const extract = (profile: 'balanced' | 'high-recall' | undefined, maxBytes?: number) =>
      executor.execute(
        {
          id: `extract-${profile ?? 'default'}-${maxBytes ?? 'default'}`,
          name: 'extract_content',
          arguments: {
            snapshotId,
            jsonPath: '$.text',
            ...(maxBytes === undefined ? {} : { maxBytes }),
          },
        },
        profile === undefined
          ? undefined
          : { runState: createToolRunState(resolveRunBudget(profile)) },
      )

    const balanced = await extract('balanced')
    const highRecall = await extract('high-recall')
    const defaults = await extract(undefined)
    const balancedExplicitHigh = await extract('balanced', 10_000)
    const highRecallExplicitLow = await extract('high-recall', 1_024)

    const balancedBody = JSON.parse(balanced.result.content) as Record<string, any>
    const highBody = JSON.parse(highRecall.result.content) as Record<string, any>
    const defaultBody = JSON.parse(defaults.result.content) as Record<string, any>
    const cappedHighBody = JSON.parse(balancedExplicitHigh.result.content) as Record<string, any>
    const cappedLowBody = JSON.parse(highRecallExplicitLow.result.content) as Record<string, any>

    expect(Buffer.byteLength(balanced.result.content, 'utf8')).toBeLessThanOrEqual(4_096)
    expect(balancedBody.text.length).toBeGreaterThan(3_000)
    expect(Buffer.byteLength(highRecall.result.content, 'utf8')).toBeLessThanOrEqual(8_192)
    expect(highBody.text.length).toBeGreaterThan(6_000)
    expect(Buffer.byteLength(defaults.result.content, 'utf8')).toBeLessThanOrEqual(8_192)
    expect(defaultBody.text.length).toBeGreaterThan(6_000)
    expect(Buffer.byteLength(balancedExplicitHigh.result.content, 'utf8')).toBeLessThanOrEqual(
      4_096,
    )
    expect(cappedHighBody.text.length).toBeGreaterThan(3_000)
    expect(Buffer.byteLength(highRecallExplicitLow.result.content, 'utf8')).toBeLessThanOrEqual(
      1_024,
    )
    expect(cappedLowBody.text.length).toBeLessThan(1_024)
  })

  it('returns a bounded default fetch_page payload with snapshot, segments, quality, and recall', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(RICH_HTML))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache({ maxEntries: 4, maxBytes: 100_000 })
    const executor = createFetchToolExecutor(client, {
      snapshotCache: cache,
      maxTextBytes: 2_000,
    })

    const execution = await executor.execute({
      id: 'fetch-default',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/article' },
    })
    const payload = JSON.parse(execution.result.content) as Record<string, any>

    expect(execution.result.isError).toBeUndefined()
    expect(payload.snapshotId).toMatch(/^snap_/)
    expect(payload.finalUrl).toBe('https://example.com/article')
    expect(payload.title).toBe('Deep research article')
    expect(payload.description).toBe('A detailed description')
    expect(payload.text).toContain('BODY-MARKER')
    expect(payload.text).toContain('中文正文')
    expect(payload.navigation.links).toEqual(
      expect.arrayContaining([
        { text: 'Home', href: 'https://example.com/home' },
        { text: 'Next page', href: 'https://example.com/article?page=2' },
      ]),
    )
    expect(payload.segmentIndex.recoveryRef).toBe(`snapshot:${payload.snapshotId}#index`)
    expect(payload.segmentIndex.byKind).toMatchObject({
      body: expect.any(Number),
      heading: expect.any(Number),
      table: expect.any(Number),
      list: expect.any(Number),
      footnote: expect.any(Number),
      appendix: expect.any(Number),
      metadata: expect.any(Number),
      navigation: expect.any(Number),
      pagination: expect.any(Number),
      link: expect.any(Number),
    })
    for (const kind of [
      'body',
      'heading',
      'table',
      'list',
      'footnote',
      'appendix',
      'metadata',
      'navigation',
      'pagination',
      'link',
    ]) {
      expect(payload.segmentIndex.byKind[kind]).toBeGreaterThan(0)
    }
    expect(payload).not.toHaveProperty('artifactRef')
    expect(payload.contentFingerprint).toMatch(/^webfetch:sha256:/)
    expect(payload.pageQuality).toEqual({ status: 'ok' })
    expect(payload).not.toHaveProperty('diagnostics')
    expect(payload).not.toHaveProperty('recall')
    expect(payload).not.toHaveProperty('redirects')
    expect(payload).not.toHaveProperty('contentLength')
    expect(payload).not.toHaveProperty('contentType')
    expect(payload).not.toHaveProperty('ogTitle')
    expect(payload).not.toHaveProperty('ogImage')
    expect(payload.truncated).toBe(false)
    expect(payload).not.toHaveProperty('html')
    expect(payload).not.toHaveProperty('body')
    expect(execution.result.content).not.toContain('<table>')
    expect(execution.result.content).not.toContain('<main>')
    expect(execution.result.content).not.toContain('SHOULD_NOT_APPEAR')
    expect(execution.result.artifactRefs).not.toContain(payload.contentFingerprint)
    expect(execution.result.segmentRefs?.length).toBeGreaterThan(0)
    expect(execution.result.diagnostics).toMatchObject({
      snapshotId: payload.snapshotId,
      pageQuality: { status: 'ok' },
      recall: expect.objectContaining({
        stage: 'fetch',
        discoveredCount: 1,
        retainedCount: 1,
      }),
      recalls: {
        fetch: expect.objectContaining({ stage: 'fetch' }),
        extract: expect.objectContaining({ stage: 'extract' }),
        context: expect.objectContaining({ stage: 'context' }),
      },
    })
    expect(execution.result.truncated).toBe(false)
    expect(execution.result.terminationReason).toBe('completed')
  })

  it('applies balanced and high-recall payload budgets to fetch_page content', async () => {
    const links = Array.from(
      { length: 20 },
      (_, index) => `<a href="/link-${index}">Link ${index}</a>`,
    ).join('')
    const sections = Array.from(
      { length: 30 },
      (_, index) =>
        `<section id="section-${index}"><h2>Heading ${index}</h2><p>${'中文内容'.repeat(160)}</p></section>`,
    ).join('')
    const html = `<html><head><title>Profile page</title></head><body><nav>${links}</nav><main><h1>Profile</h1>${sections}</main></body></html>`
    const client = new WebFetchClient({
      fetchImpl: vi.fn(async () => htmlResponse(html)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 2_000_000 })
    const tool = createFetchPageTool(client, { snapshotCache: cache })
    const executor = createToolExecutor(
      (() => {
        const registry = createToolRegistry()
        registry.register(tool)
        return registry
      })(),
    )

    const balancedState = createToolRunState(resolveRunBudget('balanced'))
    const highRecallState = createToolRunState(resolveRunBudget('high-recall'))
    const balancedExecution = await executor.execute(
      {
        id: 'fetch-balanced',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/profile-page' },
      },
      { runState: balancedState },
    )
    const highExecution = await executor.execute(
      {
        id: 'fetch-high',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/profile-page' },
      },
      { runState: highRecallState },
    )
    const balanced = JSON.parse(balancedExecution.result.content) as Record<string, any>
    const high = JSON.parse(highExecution.result.content) as Record<string, any>

    expect(balancedExecution.result.providerContextBytes).toBeLessThanOrEqual(8_192)
    expect(highExecution.result.providerContextBytes).toBeLessThanOrEqual(16_384)
    expect(highExecution.result.providerContextBytes).toBeGreaterThan(
      balancedExecution.result.providerContextBytes,
    )
    expect(balanced.segmentIndex.returnedSegments).toBeLessThanOrEqual(12)
    expect(high.segmentIndex.returnedSegments).toBeGreaterThan(
      balanced.segmentIndex.returnedSegments,
    )
    expect(balanced.navigation.links.length).toBeLessThanOrEqual(8)
    expect(high.navigation.links.length).toBeGreaterThan(balanced.navigation.links.length)
    expect(balanced).not.toHaveProperty('diagnostics')
    expect(balanced).not.toHaveProperty('recall')
  })

  it('caps fetch requests to the profile timeout budget', async () => {
    const timeouts: Array<number | undefined> = []
    const client = {
      async fetchPage(input: { readonly timeoutMs?: number }) {
        timeouts.push(input.timeoutMs)
        return {
          finalUrl: 'https://example.com/profile-timeout',
          status: 200,
          contentType: 'text/html',
          body: '<html><body><main><p>ok</p></main></body></html>',
          redirects: [],
        }
      },
    } as unknown as WebFetchClient
    const tool = createFetchPageTool(client)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    await tool.execute(
      { url: 'https://example.com/profile-timeout' },
      { signal: new AbortController().signal, timeoutMs: 20_000, runState },
    )

    expect(timeouts).toEqual([15_000])
  })

  it('returns structured fetch_page timeout diagnostics before the executor timeout', async () => {
    const fetchImpl = vi.fn(() => new Promise<Response>(() => undefined))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    const executor = createToolExecutor(registry, 500)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const execution = await executor.execute(
      {
        id: 'fetch-structured-timeout',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/hangs', timeoutMs: 20 },
      },
      { runState },
    )

    expect(execution.result).toMatchObject({
      isError: true,
      errorCode: 'timeout',
      terminationReason: 'timeout',
    })
    expect(JSON.parse(execution.result.content)).toMatchObject({
      error: 'timeout',
      failureKind: 'transient',
      retryable: true,
      actionHint: expect.any(String),
    })
    expect(execution.result.diagnostics).toMatchObject({
      status: 'timeout',
      errorCode: 'timeout',
      failureKind: 'transient',
      retryable: true,
      actionHint: expect.any(String),
    })
    expect(execution.result.content).not.toContain('tool timed out')
    expect(execution.result.content).not.toContain('response-too-large')
  }, 1000)

  it('retries one transient fetch failure within the same tool call', async () => {
    const html = '<html><body><main><p>retry ok</p></main></body></html>'
    const fetchPage = vi
      .fn()
      .mockRejectedValueOnce(new WebFetchError('network-error', 'network temporarily unavailable'))
      .mockResolvedValueOnce({
        finalUrl: 'https://example.com/retry-once',
        status: 200,
        contentType: 'text/html',
        body: html,
        html,
        text: 'retry ok',
        links: [],
        redirects: [],
      })
    const client = { fetchPage } as unknown as WebFetchClient
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    const executor = createToolExecutor(registry)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const execution = await executor.execute(
      {
        id: 'fetch-auto-retry',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/retry-once' },
      },
      { runState },
    )

    expect(execution.result.isError).toBeUndefined()
    expect(JSON.parse(execution.result.content)).toMatchObject({
      snapshotId: expect.any(String),
      text: 'retry ok',
    })
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })

  it('does not auto-retry a transient fetch failure that already took longer than two seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const fetchPage = vi
        .fn()
        .mockImplementationOnce(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 2_500))
          throw new WebFetchError('network-error', 'slow network failure')
        })
        .mockRejectedValue(new WebFetchError('network-error', 'retry should not happen'))
      const client = { fetchPage } as unknown as WebFetchClient
      const cache = new PageSnapshotCache()
      const registry = createToolRegistry()
      registry.register(createFetchPageTool(client, { snapshotCache: cache }))
      const executor = createToolExecutor(registry)
      const runState = createToolRunState(resolveRunBudget('balanced'))

      const pending = executor.execute(
        {
          id: 'fetch-slow-transient',
          name: 'fetch_page',
          arguments: { url: 'https://example.com/slow-transient' },
        },
        { runState },
      )
      await vi.advanceTimersByTimeAsync(2_500)
      const execution = await pending

      expect(execution.result).toMatchObject({ isError: true })
      expect(execution.result.diagnostics).toMatchObject({
        status: 'network-error',
        failureKind: 'transient',
        retryable: true,
      })
      expect(fetchPage).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('releases a transient fetch claim so the same URL can be retried within budget', async () => {
    const html = '<html><body><main><p>retry ok</p></main></body></html>'
    const fetchPage = vi
      .fn()
      .mockRejectedValueOnce(new WebFetchError('timeout', 'request timed out'))
      .mockRejectedValueOnce(new WebFetchError('timeout', 'request timed out'))
      .mockResolvedValueOnce({
        finalUrl: 'https://example.com/retry',
        status: 200,
        contentType: 'text/html',
        body: html,
        html,
        text: 'retry ok',
        links: [],
        redirects: [],
      })
    const client = { fetchPage } as unknown as WebFetchClient
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    const executor = createToolExecutor(registry)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const first = await executor.execute(
      {
        id: 'fetch-transient-failure',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/retry' },
      },
      { runState },
    )
    const second = await executor.execute(
      {
        id: 'fetch-transient-retry',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/retry' },
      },
      { runState },
    )

    expect(first.result).toMatchObject({ isError: true, errorCode: 'timeout' })
    expect(second.result.isError).toBeUndefined()
    expect(JSON.parse(second.result.content)).toMatchObject({
      snapshotId: expect.any(String),
      text: 'retry ok',
    })
    expect(fetchPage).toHaveBeenCalledTimes(3)
  })

  it('does not auto-retry a deterministic fetch failure', async () => {
    const fetchPage = vi
      .fn()
      .mockRejectedValue(new WebFetchError('unsafe-address', 'blocked address'))
    const client = { fetchPage } as unknown as WebFetchClient
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    const executor = createToolExecutor(registry)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const execution = await executor.execute(
      {
        id: 'fetch-deterministic-failure',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/blocked' },
      },
      { runState },
    )

    expect(execution.result).toMatchObject({ isError: true })
    expect(execution.result.diagnostics).toMatchObject({
      errorCode: 'unsafe-address',
      retryable: false,
    })
    expect(fetchPage).toHaveBeenCalledTimes(1)
  })

  it('shares one snapshot across preset fetch, link parsing, and content extraction', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(RICH_HTML))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const context = createContext(createEventDispatcher())
    await context.use(webFetchPreset({ client }))
    const registry = context.require(toolRegistryToken)
    const executor = createToolExecutor(registry)

    const fetched = await executor.execute({
      id: 'fetch-shared',
      name: 'fetch_page',
      arguments: { url: 'https://EXAMPLE.com:443/article#intro' },
    })
    const payload = JSON.parse(fetched.result.content) as Record<string, any>
    const snapshotId = String(payload.snapshotId)

    const parsed = await executor.execute({
      id: 'links-shared',
      name: 'parse_links',
      arguments: { snapshotId },
    })
    const extracted = await executor.execute({
      id: 'extract-shared',
      name: 'extract_content',
      arguments: { snapshotId, selector: '#footnotes' },
    })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(payload.finalUrl).toBe('https://example.com/article')
    expect(parsed.result.content).toContain('https://example.com/home')
    expect(parsed.result.diagnostics).toMatchObject({ snapshotId })
    expect(extracted.result.content).toContain('Footnote marker FN-1')
    expect(extracted.result.diagnostics).toMatchObject({ snapshotId })
    await context.dispose()
  })

  it('retains raw HTML when an artifact store is configured and never embeds it in payloads', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(RICH_HTML))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache({ maxEntries: 4, maxBytes: 100_000 })
    const executor = createFetchToolExecutor(client, { snapshotCache: cache })
    const store = new MemoryArtifactStore()
    const executionOptions: ToolExecutionOptions = { artifactStore: store }

    const first = await executor.execute(
      {
        id: 'fetch-no-raw',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/article' },
      },
      executionOptions,
    )
    const firstPayload = JSON.parse(first.result.content) as Record<string, any>

    expect(store.values.size).toBe(1)
    expect(firstPayload).not.toHaveProperty('artifactRef')
    expect(firstPayload.contentFingerprint).toMatch(/^webfetch:sha256:/)
    expect(firstPayload).not.toHaveProperty('rawHtml')
    expect(firstPayload.rawHtmlArtifactRef).toMatch(/^\.artifacts\/sha256\//)
    expect(first.result.artifactRefs).toContain(firstPayload.rawHtmlArtifactRef)

    const second = await executor.execute(
      {
        id: 'fetch-raw',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/article', retainRawHtml: true },
      },
      executionOptions,
    )
    const secondPayload = JSON.parse(second.result.content) as Record<string, any>
    const storedRef = String(secondPayload.rawHtmlArtifactRef)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(store.values.size).toBeGreaterThanOrEqual(1)
    expect(storedRef).toMatch(/^\.artifacts\/sha256\//)
    expect(await store.get(storedRef)).toBe(RICH_HTML)
    expect(second.result.artifactRefs).toContain(storedRef)
    expect(second.result.content).not.toContain('<main>')
  })

  it('records the complete extracted text before fetch_page applies its context budget', async () => {
    const bodyText = '0123456789'.repeat(1_100)
    const html = `<html><body><main><p>${bodyText}</p></main></body></html>`
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(htmlResponse(html)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 200_000 })
    const executor = createFetchToolExecutor(client, {
      snapshotCache: cache,
      maxTextBytes: 80,
    })

    const execution = await executor.execute({
      id: 'fetch-full-text',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/full-text' },
    })
    const payload = JSON.parse(execution.result.content) as Record<string, any>

    const recall = (execution.result.diagnostics as Record<string, any>).recalls.context
    expect(recall.discoveredCount).toBe(Buffer.byteLength(bodyText, 'utf8'))
    expect(recall.retainedCount).toBeLessThan(recall.discoveredCount)
    expect(payload.textTruncated).toBe(true)
  })

  it('bounds extracted text and records context-budget omissions in recall', async () => {
    const bodyText = 'a'.repeat(500)
    const largeHtml = `<html><head><title>Large hidden source</title><script>${'secret'.repeat(10_000)}</script></head><body><main><p>${bodyText}</p></main></body></html>`
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(htmlResponse(largeHtml)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 200_000 })
    const executor = createFetchToolExecutor(client, {
      snapshotCache: cache,
      maxTextBytes: 80,
    })

    const execution = await executor.execute({
      id: 'fetch-large',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/large' },
    })
    const payload = JSON.parse(execution.result.content) as Record<string, any>

    expect(Buffer.byteLength(payload.text, 'utf8')).toBeLessThanOrEqual(80)
    expect(payload.textTruncated).toBe(true)
    expect(payload.truncated).toBe(true)
    const recall = (execution.result.diagnostics as Record<string, any>).recalls.context
    expect(recall.discoveredCount).toBeGreaterThan(recall.retainedCount)
    expect(recall.droppedReasons).toHaveProperty('content-budget')
    expect(execution.result.content).not.toContain('secretsecret')
    expect(Buffer.byteLength(execution.result.content, 'utf8')).toBeLessThan(5_000)
    expect(execution.result.truncated).toBe(true)
    expect(execution.result.terminationReason).toBe('size-limit')
  })

  it.each([
    [
      'captcha',
      '<html><head><title>Security check</title></head><body><form action="/challenge"><input name="captcha" placeholder="Enter captcha" /><button>Continue</button></form></body></html>',
      200,
    ],
    [
      'anti-bot',
      '<html><head><title>Access denied</title></head><body><h1>Access denied</h1><p>Verify you are human to continue.</p></body></html>',
      200,
    ],
    [
      'login-required',
      '<html><head><title>Sign in</title></head><body><form action="/login"><input name="email" type="email" /><input name="password" type="password" /><button>Log in</button></form><p>Sign in to continue.</p></body></html>',
      200,
    ],
    ['empty', '', 200],
    ['http-error', '<article><h1>Missing</h1><p>Not found.</p></article>', 404],
  ] as const)(
    'surfaces %s page quality and records the fetch loss in recall',
    async (expectedStatus, body, status) => {
      const client = new WebFetchClient({
        fetchImpl: vi.fn().mockResolvedValue(htmlResponse(body, status)),
        resolveHostname: publicDns,
      })
      const executor = createFetchToolExecutor(client, {
        snapshotCache: new PageSnapshotCache({ maxEntries: 2, maxBytes: 20_000 }),
      })

      const execution = await executor.execute({
        id: `fetch-${expectedStatus}`,
        name: 'fetch_page',
        arguments: { url: `https://example.com/${expectedStatus}` },
      })
      const payload = JSON.parse(execution.result.content) as Record<string, any>

      expect(payload.pageQuality).toEqual({ status: expectedStatus })
      const diagnostics = execution.result.diagnostics as Record<string, any>
      expect(diagnostics.pageQuality).toMatchObject({
        status: expectedStatus,
        reason: expect.any(String),
      })
      expect(diagnostics.recall.retainedCount).toBe(0)
      expect(Object.keys(diagnostics.recall.droppedReasons).length).toBeGreaterThan(0)
    },
  )
})

describe('H5 R4 tool loop policy', () => {
  it('returns a recoverable snapshot reference for duplicate fetches', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(htmlResponse('<html><body><main><p>Hello run</p></main></body></html>'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const tool = createFetchPageTool(client, { snapshotCache: cache })
    const runState = createToolRunState(resolveRunBudget('balanced'))
    const context = { signal: new AbortController().signal, timeoutMs: 5000, runState }

    const first = await tool.execute({ url: 'https://example.com/article' }, context)
    const firstPayload = JSON.parse(first.content) as { snapshotId: string }
    const second = await tool.execute({ url: 'https://example.com/article#section-2' }, context)
    const payload = JSON.parse(second.content) as Record<string, unknown>

    expect(second.duplicate).toBe('exact')
    expect(payload.snapshotId).toBe(firstPayload.snapshotId)
    expect(String(payload.actionHint)).toContain('extract_content')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('returns a bounded outline fallback when the per-snapshot extract budget is exhausted', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        htmlResponse(
          '<html><body><main><h1>Limits</h1><h2>Retry policy</h2><p>Rate limit 429 retry after 30 seconds</p></main></body></html>',
        ),
      )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const fetchTool = createFetchPageTool(client, { snapshotCache: cache })
    const extractTool = createExtractContentTool(cache)
    const runState = createToolRunState(resolveRunBudget('balanced'))
    const context = { signal: new AbortController().signal, timeoutMs: 5000, runState }

    const fetched = await fetchTool.execute({ url: 'https://example.com/limits' }, context)
    const snapshotId = (JSON.parse(fetched.content) as { snapshotId: string }).snapshotId
    const extract = (find: string) => extractTool.execute({ snapshotId, find }, context)

    await extract('limit')
    await extract('429')
    await extract('retry')
    const blocked = await extract('seconds')
    const payload = JSON.parse(blocked.content) as Record<string, unknown>

    expect(payload.fallback).toBe(true)
    expect(payload.fallbackReason).toBe('extract-budget-exhausted')
    expect(payload.budgetScope).toBe('snapshot')
    expect(JSON.stringify(payload)).toContain('Retry policy')
    expect(blocked.isError).not.toBe(true)
  })

  it('cools down a host after two transient failures and spares other hosts', async () => {
    const fetchImpl = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('healthy.example.com')) {
        return htmlResponse('<html><body><p>other host ok</p></body></html>')
      }
      throw new WebFetchError('http-error', 'rate limited', { diagnostics: { statusCode: 429 } })
    })
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const tool = createFetchPageTool(client)
    const runState = createToolRunState(resolveRunBudget('balanced'))
    const context = { signal: new AbortController().signal, timeoutMs: 5000, runState }

    await tool.execute({ url: 'https://flaky.example.com/a' }, context)
    await tool.execute({ url: 'https://flaky.example.com/b' }, context)
    const cooled = await tool.execute({ url: 'https://flaky.example.com/c' }, context)
    const payload = JSON.parse(cooled.content) as Record<string, unknown>

    expect(cooled.isError).toBe(true)
    expect(payload.hostCooldown).toMatchObject({ host: 'flaky.example.com', failures: 2 })
    const callsBeforeCooldown = fetchImpl.mock.calls.length

    const other = await tool.execute({ url: 'https://healthy.example.com/a' }, context)
    expect(other.isError).not.toBe(true)
    expect(fetchImpl.mock.calls.length).toBe(callsBeforeCooldown + 1)
  })

  it('does not cool down a host after a single transient failure', async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(async () => {
        throw new WebFetchError('http-error', 'rate limited once', {
          diagnostics: { statusCode: 429 },
        })
      })
      .mockImplementationOnce(async () => {
        throw new WebFetchError('http-error', 'rate limited once', {
          diagnostics: { statusCode: 429 },
        })
      })
      .mockResolvedValue(htmlResponse('<html><body><p>recovered</p></body></html>'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const tool = createFetchPageTool(client)
    const runState = createToolRunState(resolveRunBudget('balanced'))
    const context = { signal: new AbortController().signal, timeoutMs: 5000, runState }

    await tool.execute({ url: 'https://flaky.example.com/a' }, context)
    const retry = await tool.execute({ url: 'https://flaky.example.com/b' }, context)

    expect(retry.isError).not.toBe(true)
    expect(fetchImpl.mock.calls.length).toBe(3)
  })
})

describe('fetch_page run-scoped dedupe and budgets', () => {
  it('skips normalized duplicate URLs within one run', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(htmlResponse('<html><body><main><p>Hello run</p></main></body></html>'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const tool = createFetchPageTool(client, { snapshotCache: cache })
    const runState = createToolRunState(resolveRunBudget('balanced'))
    const context = {
      signal: new AbortController().signal,
      timeoutMs: 5000,
      runState,
    }

    const first = await tool.execute(
      { url: 'https://example.com/article?utm_source=news#section' },
      context,
    )
    const second = await tool.execute({ url: 'https://example.com/article' }, context)

    expect(first.duplicate).toBeUndefined()
    expect(second).toMatchObject({
      duplicate: 'exact',
      duplicateOf: expect.any(String),
      duplicateSimilarity: 1,
    })
    expect(second.content).not.toContain('Hello run')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('returns structured budget-exhausted when maxFetches is exhausted', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse('<html><body>Hello</body></html>'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const tool = createFetchPageTool(client)
    const runState = createToolRunState(resolveRunBudget({ profile: 'balanced', maxFetches: 0 }))

    const result = await tool.execute(
      { url: 'https://example.com/article' },
      { signal: new AbortController().signal, timeoutMs: 5000, runState },
    )

    expect(result).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
      diagnostics: {
        budgetExhausted: {
          resource: 'maxFetches',
          limit: 0,
          used: 0,
        },
      },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('enforces the run redirect budget before fetching or following more hops', async () => {
    const fetchImpl = vi.fn(async (url: URL) => {
      if (url.pathname === '/redirect') {
        return new Response(null, {
          status: 302,
          headers: { location: '/final' },
        })
      }
      return htmlResponse('<html><body><main><p>Final page</p></main></body></html>')
    })
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const tool = createFetchPageTool(client, { snapshotCache: cache })

    const noRedirectBudget = createToolRunState(
      resolveRunBudget({ profile: 'balanced', maxRedirects: 0 }),
    )
    const blocked = await tool.execute(
      { url: 'https://example.com/redirect' },
      { signal: new AbortController().signal, timeoutMs: 5000, runState: noRedirectBudget },
    )
    expect(blocked).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
    })
    expect(fetchImpl).not.toHaveBeenCalled()

    const runState = createToolRunState(resolveRunBudget({ profile: 'balanced', maxRedirects: 1 }))
    const context = { signal: new AbortController().signal, timeoutMs: 5000, runState }
    const first = await tool.execute({ url: 'https://example.com/redirect' }, context)
    const second = await tool.execute({ url: 'https://example.com/other-redirect' }, context)

    expect(first.terminationReason).toBe('completed')
    expect(second).toMatchObject({
      isError: true,
      errorCode: 'budget-exhausted',
      terminationReason: 'budget-exhausted',
      diagnostics: {
        budgetExhausted: {
          resource: 'maxRedirects',
          limit: 1,
        },
      },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('deduplicates repeated extracts before enforcing the per-snapshot attempt budget', async () => {
    const registry = createToolRegistry()
    registry.register(createExtractContentTool())
    const executor = createToolExecutor(registry)
    const runState = createToolRunState(resolveRunBudget('balanced'))
    const html =
      '<html><body><main><h1>Limits</h1><p>Rate limit 429 retry after 30 seconds</p></main></body></html>'
    const extract = (id: string, find: string) =>
      executor.execute(
        {
          id,
          name: 'extract_content',
          arguments: { html, find },
        },
        { runState },
      )

    const first = await extract('extract-1', 'limit')
    const duplicate = await extract('extract-2', 'limit')
    const second = await extract('extract-3', '429')
    const third = await extract('extract-4', 'retry')
    const blocked = await extract('extract-5', 'seconds')

    expect(first.result.isError).toBeUndefined()
    expect(duplicate.result).toMatchObject({ duplicate: 'exact', duplicateSimilarity: 1 })
    expect(second.result.isError).toBeUndefined()
    expect(third.result.isError).toBeUndefined()
    // R4: snapshot-level exhaustion returns a bounded outline/ranges fallback
    // instead of a terminal error, so the model can still act on existing evidence.
    expect(blocked.result.isError).not.toBe(true)
    expect(blocked.result.diagnostics).toMatchObject({
      fallback: true,
      fallbackReason: 'extract-budget-exhausted',
      budgetScope: 'snapshot',
    })
    expect(JSON.parse(blocked.result.content)).toMatchObject({
      matched: true,
      fallback: true,
      fallbackReason: 'extract-budget-exhausted',
      budgetScope: 'snapshot',
      limit: 3,
      used: 3,
      actionHint: expect.any(String),
    })
  })

  it('enforces the whole-run extract attempt budget across distinct snapshots', async () => {
    const registry = createToolRegistry()
    registry.register(createExtractContentTool())
    const executor = createToolExecutor(registry)
    const runState = createToolRunState(resolveRunBudget('balanced'))

    for (let index = 0; index < 8; index++) {
      const allowed = await executor.execute(
        {
          id: `extract-run-${index}`,
          name: 'extract_content',
          arguments: { html: `<p>unique page ${index} marker</p>`, find: 'marker' },
        },
        { runState },
      )
      expect(allowed.result.isError).toBeUndefined()
    }

    const blocked = await executor.execute(
      {
        id: 'extract-run-9',
        name: 'extract_content',
        arguments: { html: '<p>unique page 9 marker</p>', find: 'marker' },
      },
      { runState },
    )

    // R4: run-level exhaustion also returns a bounded ranges fallback.
    expect(blocked.result.isError).not.toBe(true)
    expect(blocked.result.diagnostics).toMatchObject({
      fallback: true,
      fallbackReason: 'extract-budget-exhausted',
      budgetScope: 'run',
    })
    expect(JSON.parse(blocked.result.content)).toMatchObject({
      matched: true,
      fallback: true,
      fallbackReason: 'extract-budget-exhausted',
      budgetScope: 'run',
      limit: 8,
      used: 8,
    })
  })

  it('returns outline, range, and heading hints for misses and invalid ranges', async () => {
    const html =
      '<html><body><main><h1>Overview</h1><h2>Rate limits</h2><p>Body text for limits.</p><h2>Retries</h2><p>Retry after 30 seconds.</p></main></body></html>'
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(htmlResponse(html)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    registry.register(createExtractContentTool(cache))
    const executor = createToolExecutor(registry)
    const fetched = await executor.execute({
      id: 'fetch-recovery',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/recovery' },
    })
    const snapshotId = String(
      (JSON.parse(fetched.result.content) as Record<string, unknown>).snapshotId,
    )
    const extract = (id: string, args: Record<string, unknown>) =>
      executor.execute({
        id,
        name: 'extract_content',
        arguments: { snapshotId, ...args },
      })

    const keywordMiss = await extract('recovery-keyword', { keyword: 'definitely-missing' })
    expect(keywordMiss.result.isError).not.toBe(true)
    expect(keywordMiss.result.diagnostics).toMatchObject({
      matched: true,
      fallback: true,
      fallbackReason: 'keyword-no-match',
    })
    expect(JSON.parse(keywordMiss.result.content)).toMatchObject({
      matched: true,
      fallback: true,
      fallbackReason: 'keyword-no-match',
      available: expect.arrayContaining(['Overview', 'Rate limits', 'Retries']),
      availableHeadings: expect.arrayContaining(['Overview', 'Rate limits', 'Retries']),
      outline: expect.arrayContaining([
        expect.objectContaining({
          kind: 'heading',
          recoveryRef: expect.stringContaining(`snapshot:${snapshotId}#segment=`),
        }),
      ]),
      ranges: expect.arrayContaining([
        expect.objectContaining({ unit: 'bytes' }),
        expect.objectContaining({ unit: 'lines' }),
      ]),
      actionHint: expect.stringMatching(/outline|heading/i),
    })
    expect(keywordMiss.result.content).toContain('"outline"')
    expect(keywordMiss.result.content).toContain('"ranges"')

    const findMiss = await extract('recovery-find', { find: 'definitely-missing' })
    expect(findMiss.result).toMatchObject({
      isError: true,
      errorCode: 'not-found',
      diagnostics: {
        reason: 'find-no-match',
        availableHeadings: expect.arrayContaining(['Overview', 'Rate limits', 'Retries']),
        outline: expect.any(Array),
        ranges: expect.any(Array),
        recoveryRef: `snapshot:${snapshotId}#index`,
        actionHint: expect.stringMatching(/outline|heading/i),
      },
    })

    const lineRangeMiss = await extract('recovery-lines', { lineStart: 1, lineEnd: 999 })
    expect(lineRangeMiss.result).toMatchObject({
      isError: true,
      errorCode: 'not-found',
      diagnostics: {
        reason: 'line-range-out-of-bounds',
        outline: expect.any(Array),
        ranges: expect.arrayContaining([expect.objectContaining({ unit: 'lines' })]),
        actionHint: expect.stringMatching(/range|outline/i),
      },
    })

    const invalidRange = await extract('recovery-invalid-range', {
      byteStart: 20,
      byteEnd: 10,
    })
    expect(invalidRange.result).toMatchObject({
      isError: true,
      errorCode: 'invalid-input',
      diagnostics: {
        reason: 'invalid-range',
        ranges: expect.any(Array),
        actionHint: expect.any(String),
      },
    })
  })
})

it('exposes compact safe response metadata while keeping detailed diagnostics separate', async () => {
  const html =
    '<html><head><link rel="canonical" href="https://example.com/final"></head><body><main><p>metadata ok</p></main></body></html>'
  const response = new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-language': 'zh-CN',
      etag: '"v1"',
      'last-modified': 'Sat, 01 Jan 2022 00:00:00 GMT',
      vary: 'Accept-Language',
      'set-cookie': 'secret=1',
    },
  })
  const fetchImpl = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('', {
        status: 301,
        headers: { location: 'https://example.com/final' },
      }),
    )
    .mockResolvedValueOnce(response)
  const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
  const cache = new PageSnapshotCache()
  const executor = createFetchToolExecutor(client, { snapshotCache: cache })

  const execution = await executor.execute({
    id: 'fetch-response-meta',
    name: 'fetch_page',
    arguments: { url: 'https://example.com/start' },
  })
  const payload = JSON.parse(execution.result.content) as Record<string, any>

  expect(payload.responseMeta).toMatchObject({
    contentType: 'text/html; charset=utf-8',
    contentLanguage: 'zh-CN',
    etag: '"v1"',
    lastModified: 'Sat, 01 Jan 2022 00:00:00 GMT',
    vary: ['Accept-Language'],
    canonical: 'https://example.com/final',
    redirects: [{ status: 301, location: 'https://example.com/final' }],
  })
  expect(execution.result.diagnostics).toMatchObject({
    responseMetadata: expect.objectContaining({
      etag: '"v1"',
      canonical: 'https://example.com/final',
    }),
    redirectHops: [{ status: 301, location: 'https://example.com/final' }],
  })
  expect(execution.result.content).not.toContain('set-cookie')
  expect(execution.result.content).not.toContain('secret')
  expect(payload).not.toHaveProperty('diagnostics')
})

describe('H5 fetch content and recovery', () => {
  it('prefers meaningful body text over a long navigation prefix', async () => {
    const html = `<html><body><nav>${'navigation '.repeat(700)}</nav><main><h1>Result</h1><p>H5_BODY_MARKER</p></main></body></html>`
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(htmlResponse(html)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache()
    const executor = createFetchToolExecutor(client, { snapshotCache: cache })
    const fetched = await executor.execute({
      id: 'h5-body',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/body' },
    })
    expect((JSON.parse(fetched.result.content) as { text?: string }).text).toContain(
      'H5_BODY_MARKER',
    )
  })

  it('retains raw HTML for artifact recovery when an artifact store is configured', async () => {
    const client = new WebFetchClient({
      fetchImpl: vi
        .fn()
        .mockResolvedValueOnce(
          htmlResponse('<html><body><main><p>first body</p></main></body></html>'),
        )
        .mockResolvedValueOnce(
          htmlResponse('<html><body><main><p>second body</p></main></body></html>'),
        ),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache({ maxEntries: 1, maxBytes: 1_000_000 })
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    registry.register(createExtractContentTool(cache))
    const executor = createToolExecutor(registry)
    const artifactStore = new MemoryArtifactStore()

    const first = await executor.execute(
      { id: 'h5-retain-1', name: 'fetch_page', arguments: { url: 'https://example.com/first' } },
      { artifactStore },
    )
    const firstPayload = JSON.parse(first.result.content) as {
      snapshotId?: string
      rawHtmlArtifactRef?: string
    }
    expect(firstPayload.rawHtmlArtifactRef).toBeDefined()

    await executor.execute(
      { id: 'h5-retain-2', name: 'fetch_page', arguments: { url: 'https://example.com/second' } },
      { artifactStore },
    )

    const recovered = await executor.execute(
      {
        id: 'h5-retain-extract',
        name: 'extract_content',
        arguments: {
          artifactRef: firstPayload.rawHtmlArtifactRef,
          contentKind: 'html',
          keyword: 'first body',
        },
      },
      { artifactStore },
    )
    expect(recovered.result.isError).not.toBe(true)
  })
})

describe('H5 R3 fetch payload slimming', () => {
  it('keeps the payload below the profile envelope while preserving evidence and recovery', async () => {
    const html = `<html><head><title>Long document</title><meta name="description" content="A detailed description"></head><body><main><h1>Long document</h1>${Array.from({ length: 500 }, (_, index) => `<p>Paragraph ${index} with useful evidence.</p>`).join('')}</main></body></html>`
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(htmlResponse(html)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache()
    const executor = createFetchToolExecutor(client, { snapshotCache: cache })
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const execution = await executor.execute(
      {
        id: 'h5-r3-slim',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/long-document' },
      },
      { runState },
    )
    const payload = JSON.parse(execution.result.content) as Record<string, unknown>

    expect(Buffer.byteLength(execution.result.content, 'utf8')).toBeLessThanOrEqual(8_192)
    expect(payload.text).toContain('useful evidence')
    expect(payload.snapshotId).toMatch(/^snap_/)
    expect(payload.finalUrl).toBe('https://example.com/long-document')
    expect(payload.textTruncated).toBe(true)
    expect(payload.segmentIndex).toMatchObject({
      recoveryRef: expect.stringContaining(`snapshot:${payload.snapshotId}#index`),
    })
    expect(execution.result.segmentRefs).toContain(`snapshot:${payload.snapshotId}#index`)
  })
})

describe('H5 R3 extraction fallback', () => {
  it('returns an automatic bounded fallback when an exact keyword misses', async () => {
    const html =
      '<html><body><main><h1>Overview</h1><h2>Rate limits</h2><p>Body text for limits.</p><h2>Retries</h2><p>Retry after 30 seconds.</p></main></body></html>'
    const client = new WebFetchClient({
      fetchImpl: vi.fn().mockResolvedValue(htmlResponse(html)),
      resolveHostname: publicDns,
    })
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    registry.register(createExtractContentTool(cache))
    const executor = createToolExecutor(registry)
    const fetched = await executor.execute({
      id: 'h5-r3-fallback-fetch',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/fallback' },
    })
    const snapshotId = String(
      (JSON.parse(fetched.result.content) as Record<string, unknown>).snapshotId,
    )
    const execution = await executor.execute({
      id: 'h5-r3-fallback-extract',
      name: 'extract_content',
      arguments: { snapshotId, keyword: 'definitely-missing' },
    })

    expect(execution.result.isError).not.toBe(true)
    expect(execution.result.content).toContain('Overview')
    expect(execution.result.content).toContain('Rate limits')
  })
})
