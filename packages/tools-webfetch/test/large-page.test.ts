import { describe, expect, it, vi } from 'vitest'
import {
  createToolExecutor,
  createToolRegistry,
  createToolRunState,
  resolveRunBudget,
  type ToolArtifactStore,
} from '@crawler-agent/core/index.js'
import { createExtractContentTool, createFetchPageTool, WebFetchClient } from '../src/index.js'
import { PageSnapshotCache } from '../src/page-snapshot.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function response(body: string, contentType = 'text/html; charset=utf-8', status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType },
  })
}

function largeRfcHtml(): string {
  const sections: string[] = []
  for (let index = 0; index < 120; index++) {
    sections.push(
      `<section id="section-${index}"><h2>Section ${index} Heading</h2><p>${'body filler '.repeat(80)}</p></section>`,
    )
  }
  sections[15] =
    '<section id="section-15.5.22"><h2>15.5.22 Too Many Requests</h2><p>TARGET-SECTION-MARKER 429 / RFC 6585</p></section>'
  return `<html><head><title>RFC 9110 Large Page</title></head><body><main><h1>RFC 9110</h1>${sections.join('')}</main></body></html>`
}

function createExecutor(
  fetchTool: ReturnType<typeof createFetchPageTool>,
  cache: PageSnapshotCache,
) {
  const registry = createToolRegistry()
  registry.register(fetchTool)
  registry.register(createExtractContentTool(cache))
  return createToolExecutor(registry)
}

describe('large web pages and partial snapshots', () => {
  it('returns a bounded partial snapshot with totals and recoverable sections', async () => {
    const html = largeRfcHtml()
    const fetchImpl = vi.fn().mockResolvedValue(response(html))
    const client = new WebFetchClient({
      fetchImpl,
      resolveHostname: publicDns,
      maxResponseBytes: 1_000_000,
    })
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 2_000_000 })
    const fetchTool = createFetchPageTool(client, { snapshotCache: cache })
    const executor = createExecutor(fetchTool, cache)

    const execution = await executor.execute({
      id: 'fetch-large',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/rfc-9110', maxBytes: 64_000 },
    })
    const payload = JSON.parse(execution.result.content) as Record<string, any>

    expect(execution.result.isError).toBeUndefined()
    expect(payload.contentKind).toBe('html')
    expect(payload.partial).toBe(true)
    expect(payload.truncated).toBe(true)
    expect(payload.truncationReason).toBe('soft-size-limit')
    expect(Buffer.byteLength(payload.text, 'utf8')).toBeLessThanOrEqual(4_000)
    expect(payload.segmentIndex.totalSegments).toBeGreaterThanOrEqual(120)
    expect(payload.segmentIndex.returnedSegments).toBeGreaterThan(0)
    expect(payload.segmentIndex.returnedSegments).toBeLessThan(payload.segmentIndex.totalSegments)
    expect(payload.segmentIndex.segmentsTruncated).toBe(true)
    expect(payload.segmentIndex.returnedSegments).toBe(payload.segmentIndex.segments.length)
    expect(
      payload.segmentIndex.segments.every(
        (segment: { preview?: string }) =>
          segment.preview === undefined || Buffer.byteLength(segment.preview, 'utf8') <= 96,
      ),
    ).toBe(true)
    expect(cache.resolveRecoveryRef(payload.segmentIndex.recoveryRef)).toMatchObject({
      kind: 'index',
      snapshot: expect.objectContaining({
        segmentIndex: expect.objectContaining({
          segments: expect.arrayContaining([expect.objectContaining({ kind: 'heading' })]),
        }),
      }),
    })
    expect(
      Object.values(payload.segmentIndex.returnedByKind as Record<string, number>).reduce(
        (sum, value) => sum + value,
        0,
      ),
    ).toBe(payload.segmentIndex.returnedSegments)
    expect(Buffer.byteLength(JSON.stringify(payload.segmentIndex), 'utf8')).toBeLessThanOrEqual(
      4_500,
    )
    expect(Buffer.byteLength(JSON.stringify(payload.navigation), 'utf8')).toBeLessThanOrEqual(2_000)
    expect(execution.result.content).not.toContain('<h2>')
    expect(execution.result.content).not.toContain('<script')
    expect(payload.artifactRef).toMatch(/^webfetch:sha256:/)
    expect(payload.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(execution.result.artifactRefs).toContain(payload.artifactRef)

    const byHeading = await executor.execute({
      id: 'extract-heading',
      name: 'extract_content',
      arguments: { snapshotId: payload.snapshotId, heading: '15.5.22 Too Many Requests' },
    })
    expect(byHeading.result.isError).toBeUndefined()
    expect(byHeading.result.content).toContain('TARGET-SECTION-MARKER')

    const byAnchor = await executor.execute({
      id: 'extract-anchor',
      name: 'extract_content',
      arguments: { snapshotId: payload.snapshotId, anchor: 'section-15.5.22' },
    })
    expect(byAnchor.result.isError).toBeUndefined()
    expect(byAnchor.result.content).toContain('TARGET-SECTION-MARKER')

    const missing = await executor.execute({
      id: 'extract-missing',
      name: 'extract_content',
      arguments: { snapshotId: payload.snapshotId, selector: '#does-not-exist' },
    })
    expect(missing.result.isError).toBe(true)
    expect(missing.result.errorCode).toBe('not-found')
    expect(missing.result.diagnostics).toMatchObject({
      matched: false,
      reason: 'selector-no-match',
      selector: '#does-not-exist',
      availableHeadings: expect.arrayContaining(['RFC 9110', '15.5.22 Too Many Requests']),
    })
    expect(JSON.parse(missing.result.content)).toMatchObject({
      matched: false,
      reason: 'selector-no-match',
    })
  })

  it('fetches structured JSON through fetch_page without HTML segment indexing', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        response(
          JSON.stringify({ version: 'v22.0.0', lts: 'Jod', files: ['linux-x64', 'darwin-arm64'] }),
          'application/json; charset=utf-8',
        ),
      )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const fetchTool = createFetchPageTool(client, { snapshotCache: cache })
    const executor = createExecutor(fetchTool, cache)

    const execution = await executor.execute({
      id: 'fetch-json',
      name: 'fetch_page',
      arguments: { url: 'https://nodejs.org/dist/index.json' },
    })
    const payload = JSON.parse(execution.result.content) as Record<string, any>

    expect(execution.result.isError).toBeUndefined()
    expect(payload.contentKind).toBe('json')
    expect(payload.structuredSummary).toMatchObject({
      kind: 'json',
      rootType: 'object',
      keys: ['version', 'lts', 'files'],
    })
    expect(payload.text).toContain('v22.0.0')
    expect(payload.pageQuality).toMatchObject({ status: 'ok' })
    expect(payload.segmentIndex.totalSegments).toBe(0)
    expect(payload.navigation.totalLinks).toBe(0)
    expect(payload.partial).toBe(false)
    expect(payload.artifactRef).toMatch(/^webfetch:sha256:/)
    expect(payload.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('extracts JSON paths and paginates from one snapshot without refetching', async () => {
    const raw = JSON.stringify(
      Array.from({ length: 5 }, (_, index) => ({
        version: `v${20 + index}.0.0`,
        label: `release-${index}-${'x'.repeat(80)}`,
      })),
    )
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => response(raw, 'application/json; charset=utf-8'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const executor = createExecutor(createFetchPageTool(client, { snapshotCache: cache }), cache)

    const fetched = await executor.execute({
      id: 'fetch-json-range',
      name: 'fetch_page',
      arguments: { url: 'https://nodejs.org/dist/index.json' },
    })
    const payload = JSON.parse(fetched.result.content) as Record<string, any>

    const extracted = await executor.execute({
      id: 'extract-json-path',
      name: 'extract_content',
      arguments: { snapshotId: payload.snapshotId, jsonPath: '$[1].version' },
    })
    const extractedBody = JSON.parse(extracted.result.content) as Record<string, any>

    expect(extracted.result.isError).toBeUndefined()
    expect(extractedBody).toMatchObject({
      matched: true,
      contentKind: 'json',
      path: '$[1].version',
      text: 'v21.0.0',
      truncated: false,
      hasMore: false,
    })
    expect(extracted.result.diagnostics).toMatchObject({
      matched: true,
      contentKind: 'json',
      path: '$[1].version',
    })

    const firstPage = await executor.execute({
      id: 'extract-json-page-1',
      name: 'extract_content',
      arguments: {
        snapshotId: payload.snapshotId,
        jsonPath: '$',
        itemStart: 0,
        itemEnd: 5,
        maxBytes: 512,
      },
    })
    const firstPageBody = JSON.parse(firstPage.result.content) as Record<string, any>
    expect(Buffer.byteLength(firstPage.result.content, 'utf8')).toBeLessThanOrEqual(512)
    expect(firstPageBody).toMatchObject({
      matched: true,
      truncated: true,
      hasMore: true,
      nextRange: { unit: 'items', start: expect.any(Number), end: 5, total: 5 },
    })
    expect(firstPageBody.nextRecoveryRef).toContain('#json=')

    const nextPage = await executor.execute({
      id: 'extract-json-page-2',
      name: 'extract_content',
      arguments: {
        snapshotId: payload.snapshotId,
        jsonPath: '$',
        itemStart: firstPageBody.nextRange.start,
        itemEnd: 5,
        maxBytes: 512,
      },
    })
    const nextPageBody = JSON.parse(nextPage.result.content) as Record<string, any>
    expect(nextPageBody.matched).toBe(true)
    expect(nextPageBody.text).not.toBe(firstPageBody.text)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('returns structured failures for missing JSON paths and supports text ranges', async () => {
    const json = JSON.stringify({ version: 'v22.0.0' })
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(async () => response(json, 'application/json; charset=utf-8'))
      .mockImplementationOnce(async () =>
        response('alpha\nbeta\ngamma', 'text/plain; charset=utf-8'),
      )
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const executor = createExecutor(createFetchPageTool(client, { snapshotCache: cache }), cache)

    const fetchedJson = await executor.execute({
      id: 'fetch-json-missing',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/version.json' },
    })
    const jsonPayload = JSON.parse(fetchedJson.result.content) as Record<string, any>
    const missing = await executor.execute({
      id: 'extract-json-missing',
      name: 'extract_content',
      arguments: { snapshotId: jsonPayload.snapshotId, jsonPath: '$.missing' },
    })
    const missingBody = JSON.parse(missing.result.content) as Record<string, any>

    expect(missing.result).toMatchObject({ isError: true, errorCode: 'not-found' })
    expect(missingBody).toMatchObject({
      matched: false,
      contentKind: 'json',
      reason: 'json-path-no-match',
    })
    expect(missing.result.diagnostics).toMatchObject({
      matched: false,
      reason: 'json-path-no-match',
    })

    const fetchedText = await executor.execute({
      id: 'fetch-text-range',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/names.txt' },
    })
    const textPayload = JSON.parse(fetchedText.result.content) as Record<string, any>
    const textRange = await executor.execute({
      id: 'extract-text-range',
      name: 'extract_content',
      arguments: { snapshotId: textPayload.snapshotId, lineStart: 2, lineEnd: 3 },
    })
    const textBody = JSON.parse(textRange.result.content) as Record<string, any>

    expect(textRange.result.isError).toBeUndefined()
    expect(textBody).toMatchObject({
      matched: true,
      contentKind: 'text',
      text: 'beta\ngamma',
      range: { unit: 'lines', start: 2, end: 3, total: 3 },
      truncated: false,
    })
  })

  it('reads a structured artifact when the snapshot cache no longer has the page', async () => {
    const raw = JSON.stringify({ version: 'v22.0.0' })
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => response(raw, 'application/json; charset=utf-8'))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const executor = createExecutor(createFetchPageTool(client, { snapshotCache: cache }), cache)
    const store = new MemoryArtifactStore()
    const stored = await store.put(raw)

    const fetched = await executor.execute({
      id: 'fetch-for-artifact',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/artifact.json' },
    })
    expect(fetched.result.isError).toBeUndefined()
    cache.clear()

    const extracted = await executor.execute(
      {
        id: 'extract-from-artifact',
        name: 'extract_content',
        arguments: {
          artifactRef: stored.ref,
          contentKind: 'json',
          jsonPath: '$.version',
        },
      },
      { artifactStore: store },
    )
    const body = JSON.parse(extracted.result.content) as Record<string, any>

    expect(extracted.result.isError).toBeUndefined()
    expect(body).toMatchObject({
      matched: true,
      contentKind: 'json',
      path: '$.version',
      text: 'v22.0.0',
    })
    expect(body.recoveryRef).toContain(`artifact:${encodeURIComponent(stored.ref)}#json=`)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('returns a deterministic size failure while keeping partial artifact metadata', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        response(`<html><body><main><p>${'large '.repeat(200)}</p></main></body></html>`),
      )
    const client = new WebFetchClient({
      fetchImpl,
      resolveHostname: publicDns,
      maxResponseBytes: 200,
    })
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 200_000 })
    const fetchTool = createFetchPageTool(client, { snapshotCache: cache })
    const executor = createExecutor(fetchTool, cache)
    const store = new MemoryArtifactStore()

    const execution = await executor.execute(
      {
        id: 'fetch-hard-limit',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/huge', maxBytes: 100 },
      },
      { artifactStore: store },
    )
    const payload = JSON.parse(execution.result.content) as Record<string, any>

    expect(execution.result).toMatchObject({
      isError: true,
      errorCode: 'execution-error',
      terminationReason: 'size-limit',
      truncated: true,
    })
    expect(execution.result.diagnostics).toMatchObject({
      status: 'response-too-large',
      failureKind: 'deterministic',
      retryable: false,
      partial: true,
      actionHint: expect.any(String),
    })
    expect(payload.partial).toBe(true)
    expect(payload.artifactRef).toMatch(/^webfetch:sha256:/)
    expect(payload.partialArtifactRef).toMatch(/^\.artifacts\/sha256\//)
    expect(store.values.size).toBeGreaterThanOrEqual(1)
    expect(await store.get(payload.partialArtifactRef)).toContain('<main>')
    expect(execution.result.artifactRefs).toContain(payload.partialArtifactRef)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('classifies deterministic and transient failures and remembers deterministic ones per run', async () => {
    const unsupportedFetch = vi
      .fn()
      .mockResolvedValue(response('binary', 'application/octet-stream'))
    const client = new WebFetchClient({
      fetchImpl: unsupportedFetch,
      resolveHostname: publicDns,
    })
    const fetchTool = createFetchPageTool(client)
    const executor = createToolExecutor(
      (() => {
        const registry = createToolRegistry()
        registry.register(fetchTool)
        return registry
      })(),
    )
    const runState = createToolRunState(resolveRunBudget('balanced'))

    const first = await executor.execute(
      {
        id: 'fetch-unsupported-1',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/binary', maxBytes: 1_000 },
      },
      { runState },
    )
    const second = await executor.execute(
      {
        id: 'fetch-unsupported-2',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/binary', maxBytes: 10_000 },
      },
      { runState },
    )

    expect(first.result).toMatchObject({
      isError: true,
      errorCode: 'execution-error',
      diagnostics: {
        status: 'unsupported-content-type',
        failureKind: 'deterministic',
        retryable: false,
        actionHint: expect.any(String),
      },
    })
    expect(second.result).toMatchObject({
      isError: true,
      errorCode: 'execution-error',
      diagnostics: {
        status: 'unsupported-content-type',
        failureKind: 'deterministic',
        retryable: false,
      },
    })
    expect(unsupportedFetch).toHaveBeenCalledTimes(1)

    const transientClient = new WebFetchClient({
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('socket closed')),
      resolveHostname: publicDns,
    })
    const transientTool = createFetchPageTool(transientClient)
    const transientExecutor = createToolExecutor(
      (() => {
        const registry = createToolRegistry()
        registry.register(transientTool)
        return registry
      })(),
    )
    const transient = await transientExecutor.execute(
      {
        id: 'fetch-transient',
        name: 'fetch_page',
        arguments: { url: 'https://example.com/transient' },
      },
      { runState: createToolRunState(resolveRunBudget('balanced')) },
    )
    expect(transient.result).toMatchObject({
      isError: true,
      errorCode: 'execution-error',
      diagnostics: {
        status: 'network-error',
        failureKind: 'transient',
        retryable: true,
        actionHint: expect.any(String),
      },
    })
  })

  it('marks fetch_page as read-only and parallel-safe', () => {
    const client = new WebFetchClient({ fetchImpl: vi.fn(), resolveHostname: publicDns })
    const tool = createFetchPageTool(client)

    expect(tool.readOnly).toBe(true)
    expect(tool.parallelSafe).toBe(true)
  })
})

class MemoryArtifactStore implements ToolArtifactStore {
  readonly values = new Map<string, string>()

  async put(content: string) {
    const bytes = Buffer.byteLength(content, 'utf8')
    const ref = `.artifacts/sha256/test/large-artifact-${this.values.size + 1}.txt`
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
