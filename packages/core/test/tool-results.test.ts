import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createToolExecutor,
  createToolRegistry,
  createToolResult,
  createToolResultBudgetTracker,
  createToolResultDeduplicator,
  processToolResult,
} from '../src/index.js'
import type { ArtifactWriteResult, ToolArtifactStore, ToolResult } from '../src/index.js'

class MemoryArtifactStore implements ToolArtifactStore {
  readonly entries = new Map<string, { readonly content: string; readonly digest: string }>()

  async put(content: string): Promise<ArtifactWriteResult> {
    if (content.length === 0) {
      throw new Error('empty artifact')
    }
    const digest = createHash('sha256')
      .update(content.normalize('NFC').replace(/\r\n?/g, '\n'))
      .digest('hex')
    const ref = `.artifacts/sha256/${digest.slice(0, 2)}/${digest}.txt`
    const existing = this.entries.get(ref)
    if (existing !== undefined) {
      return {
        ref,
        bytes: Buffer.byteLength(existing.content, 'utf8'),
        estimatedTokens: Math.ceil(Buffer.byteLength(existing.content, 'utf8') / 4),
        status: 'deduped',
        dedupeReason: 'same-content-hash',
      }
    }
    this.entries.set(ref, { content, digest })
    const bytes = Buffer.byteLength(content, 'utf8')
    return {
      ref,
      bytes,
      estimatedTokens: Math.ceil(bytes / 4),
      status: 'created',
      dedupeReason: 'new-content',
    }
  }

  async get(ref: string): Promise<string> {
    const entry = this.entries.get(ref)
    if (entry === undefined) {
      throw new Error(`artifact not found: ${ref}`)
    }
    return entry.content
  }
}

describe('tool result envelopes', () => {
  it('enforces byte limits while preserving raw size and token estimates', () => {
    const result = createToolResult({ content: 'x'.repeat(1000) }, { maxBytes: 100 })

    expect(result.truncated).toBe(true)
    expect(result.rawResultBytes).toBe(1000)
    expect(result.providerContextBytes).toBeLessThanOrEqual(100)
    expect(result.estimatedTokens).toBeGreaterThan(0)
    expect(Buffer.byteLength(result.content, 'utf8')).toBeLessThanOrEqual(100)
    expect(result.terminationReason).toBe('size-limit')
  })

  it('enforces estimated-token limits with the same byte ceiling', () => {
    const result = createToolResult({ content: 'y'.repeat(1000) }, { maxEstimatedTokens: 10 })

    expect(result.truncated).toBe(true)
    expect(result.providerContextBytes).toBeLessThanOrEqual(40)
    expect(result.estimatedTokens).toBeLessThanOrEqual(10)
    expect(result.terminationReason).toBe('size-limit')
  })

  it('enforces estimated-token limits for non-ASCII content conservatively', () => {
    const result = createToolResult(
      { content: '中'.repeat(100) },
      { maxBytes: 1_000, maxEstimatedTokens: 50 },
    )

    expect(result.truncated).toBe(true)
    expect(result.content).toBe('中'.repeat(50))
    expect(result.providerContextBytes).toBe(150)
    expect(result.estimatedTokens).toBe(50)
    expect(result.terminationReason).toBe('size-limit')
  })

  it('truncates UTF-8 content without splitting a multibyte character', () => {
    const result = createToolResult({ content: '中'.repeat(100) }, { maxBytes: 10 })

    expect(result.truncated).toBe(true)
    expect(result.providerContextBytes).toBe(Buffer.byteLength(result.content, 'utf8'))
    expect(result.providerContextBytes).toBeLessThanOrEqual(10)
    expect(result.content).not.toContain('\uFFFD')
    expect(Buffer.from(result.content, 'utf8').toString('utf8')).toBe(result.content)
  })

  it('represents an empty result explicitly', () => {
    const result = createToolResult({ content: '' })

    expect(result.content).toBe('')
    expect(result.rawResultBytes).toBe(0)
    expect(result.providerContextBytes).toBe(0)
    expect(result.estimatedTokens).toBe(0)
    expect(result.truncated).toBe(false)
    expect(result.terminationReason).toBe('completed')
    expect(result.contentDigest).toBe(
      'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
    expect(result.contentSummary).toBe('')
  })

  it('records a bounded content summary, digest, and structured sources', () => {
    const source = {
      sourceId: 'source-1',
      title: 'Example',
      url: 'https://example.com/page',
      domain: 'example.com',
    }
    const content = `  ${'evidence '.repeat(100)}\nsecond line`
    const result = createToolResult(
      {
        content,
        artifactRefs: ['.artifacts/previous.txt'],
        segmentRefs: ['segment:2'],
        sources: [source],
      },
      { maxSummaryBytes: 32 },
    )

    expect(result.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(Buffer.byteLength(result.contentSummary ?? '', 'utf8')).toBeLessThanOrEqual(32)
    expect(result.contentSummary).not.toContain('\n')
    expect(result.artifactRefs).toEqual(['.artifacts/previous.txt'])
    expect(result.segmentRefs).toEqual(['segment:2'])
    expect(result.sources).toEqual([source])
  })

  it('classifies exact duplicates by normalized content without changing the first result', () => {
    const deduplicator = createToolResultDeduplicator()
    const first = createToolResult({ content: 'same\r\nbody' }, { deduplicator })
    const second = createToolResult({ content: 'same\nbody' }, { deduplicator })

    expect(first.duplicate).toBeUndefined()
    expect(second.duplicate).toBe('exact')
    expect(second.duplicateOf).toBe(first.contentDigest)
    expect(second.duplicateSimilarity).toBe(1)
    expect(second.contentDigest).toBe(first.contentDigest)
  })

  it('marks near duplicates and downweights their provider budget', () => {
    const deduplicator = createToolResultDeduplicator()
    const base = `${'retrieval evidence quality '.repeat(40)}unique ending`
    const near = base.replace('unique ending', 'unique ending changed')
    const first = createToolResult({ content: base }, { deduplicator })
    const second = createToolResult({ content: near }, { deduplicator, maxBytes: 120 })

    expect(first.duplicate).toBeUndefined()
    expect(second.duplicate).toBe('near')
    expect(second.duplicateOf).toBe(first.contentDigest)
    expect(second.duplicateSimilarity).toBeGreaterThanOrEqual(0.88)
    expect(second.duplicateSimilarity).toBeLessThan(1)
    expect(second.truncated).toBe(true)
    expect(second.providerContextBytes).toBeLessThanOrEqual(60)
    expect(second.terminationReason).toBe('size-limit')
  })

  it('persists oversized content to an artifact and keeps the provider result bounded', async () => {
    const store = new MemoryArtifactStore()
    const content = 'large result '.repeat(500)
    const result = await processToolResult(
      { content },
      { maxBytes: 80, maxEstimatedTokens: 20, artifactStore: store },
    )

    expect(result.truncated).toBe(true)
    expect(result.providerContextBytes).toBeLessThanOrEqual(80)
    expect(result.estimatedTokens).toBeLessThanOrEqual(20)
    expect(result.artifactRefs).toHaveLength(1)
    const ref = result.artifactRefs?.[0]
    expect(ref).toBeDefined()
    expect(await store.get(ref ?? '')).toBe(content)
    expect(result.diagnostics).toMatchObject({
      resultEnvelope: {
        artifact: {
          status: 'created',
          dedupeReason: 'new-content',
        },
      },
    })
  })

  it('reuses the same content-addressed artifact for identical content', async () => {
    const store = new MemoryArtifactStore()
    const content = 'same large result '.repeat(400)
    const first = await processToolResult({ content }, { maxBytes: 64, artifactStore: store })
    const second = await processToolResult({ content }, { maxBytes: 64, artifactStore: store })

    expect(first.artifactRefs?.[0]).toBeDefined()
    expect(second.artifactRefs?.[0]).toBe(first.artifactRefs?.[0])
    expect(store.entries).toHaveLength(1)
    expect(second.diagnostics).toMatchObject({
      resultEnvelope: {
        artifact: {
          status: 'deduped',
          dedupeReason: 'same-content-hash',
        },
      },
    })
  })

  it('returns a structured error when artifact persistence fails', async () => {
    const failingStore: ToolArtifactStore = {
      async put() {
        throw new Error('disk full')
      },
      async get() {
        throw new Error('disk full')
      },
    }
    const result = await processToolResult(
      { content: 'z'.repeat(1000) },
      { maxBytes: 80, artifactStore: failingStore },
    )

    expect(result.isError).toBe(true)
    expect(result.errorCode).toBe('artifact-error')
    expect(result.truncated).toBe(true)
    expect(result.rawResultBytes).toBe(1000)
    expect(result.providerContextBytes).toBeLessThanOrEqual(80)
    expect(result.terminationReason).toBe('error')
    expect(result.diagnostics).toMatchObject({
      resultEnvelope: {
        artifact: {
          status: 'failed',
          message: 'disk full',
        },
      },
    })
  })

  it('tracks and enforces a run-level byte, token, and processing-time budget', () => {
    const tracker = createToolResultBudgetTracker({
      maxBytes: 100,
      maxEstimatedTokens: 25,
      maxTimeMs: 20,
    })

    expect(tracker.remaining()).toEqual({ maxBytes: 100, maxEstimatedTokens: 25, maxTimeMs: 20 })
    tracker.consume({ bytes: 60, estimatedTokens: 15, elapsedMs: 5 })
    expect(tracker.usage).toEqual({ bytes: 60, estimatedTokens: 15, elapsedMs: 5 })
    expect(tracker.remaining()).toEqual({ maxBytes: 40, maxEstimatedTokens: 10, maxTimeMs: 15 })

    const result = createToolResult({ content: 'w'.repeat(500) }, tracker.remaining())
    expect(result.providerContextBytes).toBeLessThanOrEqual(40)
    expect(result.estimatedTokens).toBeLessThanOrEqual(10)
    expect(result.truncated).toBe(true)
  })

  it('marks a result time-limit truncated when processing time is exhausted', () => {
    const result = createToolResult({ content: 'still present' }, { maxTimeMs: 10, elapsedMs: 10 })

    expect(result.truncated).toBe(true)
    expect(result.content).toBe('')
    expect(result.providerContextBytes).toBe(0)
    expect(result.estimatedTokens).toBe(0)
    expect(result.terminationReason).toBe('time-limit')
  })

  it('preserves the input error code while bounding an artifact error', async () => {
    const failingStore: ToolArtifactStore = {
      async put() {
        throw new Error('permission denied')
      },
      async get() {
        throw new Error('permission denied')
      },
    }
    const input: ToolResult = {
      content: 'e'.repeat(1000),
      isError: true,
      errorCode: 'execution-error',
      terminationReason: 'error',
    }
    const result = await processToolResult(input, { maxBytes: 64, artifactStore: failingStore })

    expect(result.isError).toBe(true)
    expect(result.errorCode).toBe('artifact-error')
    expect(result.rawResultBytes).toBe(1000)
    expect(result.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
})

describe('tool executor result envelopes', () => {
  it('applies result budgets before returning an execution result', async () => {
    const registry = createToolRegistry()
    registry.register({
      name: 'large-tool',
      description: 'Return a large value.',
      parameters: { type: 'object' },
      execute() {
        return { content: 'q'.repeat(500) }
      },
    })

    const execution = await createToolExecutor(registry).execute(
      { id: 'large-call', name: 'large-tool', arguments: {} },
      { resultBudget: { maxBytes: 50 } },
    )

    expect(execution.result.truncated).toBe(true)
    expect(execution.result.providerContextBytes).toBeLessThanOrEqual(50)
    expect(execution.result.terminationReason).toBe('size-limit')
  })
})
