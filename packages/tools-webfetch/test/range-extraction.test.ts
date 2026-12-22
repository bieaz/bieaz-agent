import { describe, expect, it } from 'vitest'
import { extractStructuredRange } from '../src/index.js'

describe('structured range extraction', () => {
  it('extracts JSON paths and reports missing and invalid paths', () => {
    const raw = JSON.stringify([
      { version: 'v20.0.0', files: ['linux-x64', 'darwin-arm64'] },
      { version: 'v21.0.0' },
    ])

    const result = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-json',
      jsonPath: '$[0].version',
      maxBytes: 256,
    })

    expect(result).toMatchObject({
      matched: true,
      contentKind: 'json',
      path: '$[0].version',
      text: 'v20.0.0',
      truncated: false,
      hasMore: false,
    })
    expect(result.recoveryRef).toContain('snapshot:snap-json#json=')

    const missing = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-json',
      jsonPath: '$.missing',
      maxBytes: 256,
    })
    expect(missing).toMatchObject({
      matched: false,
      contentKind: 'json',
      reason: 'json-path-no-match',
    })

    const invalid = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-json',
      jsonPath: '$[',
      maxBytes: 256,
    })
    expect(invalid).toMatchObject({ matched: false, reason: 'invalid-path' })
  })

  it('paginates JSON array items within the byte budget', () => {
    const raw = JSON.stringify([
      { v: 1, label: 'alpha' },
      { v: 2, label: 'beta' },
      { v: 3, label: 'gamma' },
      { v: 4, label: 'delta' },
    ])

    const first = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-items',
      jsonPath: '$',
      itemStart: 0,
      itemEnd: 4,
      maxBytes: 40,
    })

    expect(first).toMatchObject({
      matched: true,
      truncated: true,
      hasMore: true,
      range: { unit: 'items', start: 0, total: 4 },
      nextRange: { unit: 'items', start: expect.any(Number), end: 4, total: 4 },
    })
    expect(Buffer.byteLength(first.text, 'utf8')).toBeLessThanOrEqual(40)
    expect(first.nextRecoveryRef).toContain('#json=')

    const next = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-items',
      jsonPath: '$',
      itemStart: first.nextRange?.start ?? 0,
      itemEnd: 4,
      maxBytes: 40,
    })
    expect(next.matched).toBe(true)
    expect(next.text).not.toBe(first.text)
  })

  it('projects top-level JSON fields and exposes a direct nextItemStart cursor', () => {
    const raw = JSON.stringify(
      Array.from({ length: 12 }, (_, index) => ({
        version: `v${index}.0.0`,
        date: `2026-01-${String(index + 1).padStart(2, '0')}`,
        lts: index % 2 === 0,
        files: ['linux-x64', 'darwin-arm64'],
      })),
    )

    const first = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-json-fields',
      jsonPath: '$',
      itemStart: 0,
      itemEnd: 12,
      fields: ['version', 'date', 'lts'],
      maxBytes: 240,
    })

    expect(first).toMatchObject({
      matched: true,
      contentKind: 'json',
      range: { unit: 'items', start: 0, total: 12 },
      nextRange: { unit: 'items', start: expect.any(Number), end: 12, total: 12 },
    })
    expect(first.nextItemStart).toBe(first.nextRange?.start)
    expect(first.nextItemStart).toEqual(expect.any(Number))
    expect(first.nextItemStart).toBeGreaterThan(0)
    expect(first.text).not.toContain('"files"')
    expect(Buffer.byteLength(first.text, 'utf8')).toBeLessThanOrEqual(240)

    const firstItems = JSON.parse(first.text) as Array<Record<string, unknown>>
    expect(firstItems.length).toBeGreaterThan(0)
    expect(firstItems.every((item) => !Object.hasOwn(item, 'files'))).toBe(true)

    const second = extractStructuredRange({
      rawContent: raw,
      contentKind: 'json',
      snapshotId: 'snap-json-fields',
      jsonPath: '$',
      itemStart: first.nextItemStart,
      itemEnd: 12,
      fields: ['version', 'date', 'lts'],
      maxBytes: 240,
    })
    const secondItems = JSON.parse(second.text) as Array<Record<string, unknown>>
    expect(second.matched).toBe(true)
    expect(secondItems[0]?.version).not.toBe(firstItems[0]?.version)
  })

  it('validates JSON field projection targets and does not fabricate missing fields', () => {
    const objectRaw = JSON.stringify({ version: 'v22.0.0', files: ['linux-x64'] })
    const object = extractStructuredRange({
      rawContent: objectRaw,
      contentKind: 'json',
      snapshotId: 'snap-json-object',
      jsonPath: '$',
      fields: ['version', 'lts'],
      maxBytes: 256,
    })
    expect(object.matched).toBe(true)
    expect(JSON.parse(object.text)).toEqual({ version: 'v22.0.0' })

    const arrayRaw = JSON.stringify([{ version: 'v22.0.0', date: '2026-01-01' }])
    const array = extractStructuredRange({
      rawContent: arrayRaw,
      contentKind: 'json',
      snapshotId: 'snap-json-array',
      jsonPath: '$',
      fields: ['version', 'lts'],
      maxBytes: 256,
    })
    expect(array.matched).toBe(true)
    const projected = JSON.parse(array.text) as Array<Record<string, unknown>>
    expect(projected).toEqual([{ version: 'v22.0.0' }])
    expect(Object.hasOwn(projected[0] ?? {}, 'lts')).toBe(false)

    const nonObjectArray = extractStructuredRange({
      rawContent: JSON.stringify(['alpha', 'beta']),
      contentKind: 'json',
      snapshotId: 'snap-json-non-objects',
      jsonPath: '$',
      fields: ['version'],
      maxBytes: 256,
    })
    expect(nonObjectArray).toMatchObject({ matched: false, reason: 'invalid-range' })

    const nonObject = extractStructuredRange({
      rawContent: JSON.stringify('alpha'),
      contentKind: 'json',
      snapshotId: 'snap-json-scalar',
      jsonPath: '$',
      fields: ['version'],
      maxBytes: 256,
    })
    expect(nonObject).toMatchObject({ matched: false, reason: 'invalid-range' })
  })

  it('supports text line, byte, and keyword windows with UTF-8-safe boundaries', () => {
    const raw = 'alpha\n中文😀\nomega\nlast'

    const lines = extractStructuredRange({
      rawContent: raw,
      contentKind: 'text',
      snapshotId: 'snap-text',
      lineStart: 2,
      lineEnd: 3,
      maxBytes: 256,
    })
    expect(lines).toMatchObject({
      matched: true,
      range: { unit: 'lines', start: 2, end: 3, total: 4 },
      truncated: false,
    })
    expect(lines.text).toContain('中文😀')
    expect(lines.text).toContain('omega')

    const rawBytes = 'A中B文C'
    const bytes = extractStructuredRange({
      rawContent: rawBytes,
      contentKind: 'text',
      snapshotId: 'snap-text',
      byteStart: 2,
      byteEnd: 7,
      maxBytes: 256,
    })
    expect(bytes).toMatchObject({
      matched: true,
      text: 'B',
      range: {
        unit: 'bytes',
        start: 4,
        end: 5,
        total: Buffer.byteLength(rawBytes, 'utf8'),
        adjusted: true,
      },
    })

    const keyword = extractStructuredRange({
      rawContent: raw,
      contentKind: 'text',
      snapshotId: 'snap-text',
      keyword: 'omega',
      contextLines: 1,
      maxBytes: 256,
    })
    expect(keyword.matched).toBe(true)
    expect(keyword.range).toMatchObject({ unit: 'lines', start: 2, end: 4 })
    expect(keyword.text).toContain('中文😀')
    expect(keyword.text).toContain('last')

    const missing = extractStructuredRange({
      rawContent: raw,
      contentKind: 'text',
      snapshotId: 'snap-text',
      keyword: 'missing',
      maxBytes: 256,
    })
    expect(missing).toMatchObject({ matched: false, reason: 'keyword-no-match' })
  })

  it('extracts line, byte, and keyword ranges from HTML visible text', () => {
    const raw = 'alpha\nbeta\ngamma\nTARGET here\ndelta'

    const lines = extractStructuredRange({
      rawContent: raw,
      contentKind: 'html',
      snapshotId: 'snap-html',
      lineStart: 4,
      lineEnd: 5,
      maxBytes: 256,
    })
    expect(lines).toMatchObject({
      matched: true,
      contentKind: 'html',
      text: 'TARGET here\ndelta',
      range: { unit: 'lines', start: 4, end: 5, total: 5 },
    })

    const bytes = extractStructuredRange({
      rawContent: raw,
      contentKind: 'html',
      snapshotId: 'snap-html',
      byteStart: 0,
      byteEnd: 5,
      maxBytes: 256,
    })
    expect(bytes).toMatchObject({
      matched: true,
      contentKind: 'html',
      text: 'alpha',
      range: { unit: 'bytes', start: 0, end: 5, total: Buffer.byteLength(raw, 'utf8') },
    })

    const keyword = extractStructuredRange({
      rawContent: raw,
      contentKind: 'html',
      snapshotId: 'snap-html',
      keyword: 'target',
      contextLines: 2,
      maxBytes: 256,
    })
    expect(keyword).toMatchObject({
      matched: true,
      contentKind: 'html',
      range: { unit: 'lines', start: 2, end: 5, total: 5 },
    })
    expect(keyword.text).toContain('TARGET here')
    expect(keyword.text).toContain('beta')
  })

  it('keeps an oversized keyword window within maxBytes', () => {
    const raw = `${'x'.repeat(100)}abcdefghijklmnopqrstuvwxyz`
    const result = extractStructuredRange({
      rawContent: raw,
      contentKind: 'text',
      snapshotId: 'snap-keyword-budget',
      keyword: 'abcdefghijklmnopqrstuvwxyz',
      maxBytes: 8,
    })

    expect(result.matched).toBe(true)
    expect(Buffer.byteLength(result.text, 'utf8')).toBeLessThanOrEqual(8)
  })

  it('fails cleanly when a keyword window cannot fit one UTF-8 character', () => {
    const result = extractStructuredRange({
      rawContent: '😀keyword',
      contentKind: 'text',
      snapshotId: 'snap-keyword-utf8',
      keyword: '😀',
      maxBytes: 1,
    })

    expect(result).toMatchObject({ matched: false, reason: 'empty-extraction' })
  })

  it('matches keywords across whitespace and punctuation differences', () => {
    const raw = 'alpha\n7.8.  Upgrade\nbeta'
    const result = extractStructuredRange({
      rawContent: raw,
      contentKind: 'text',
      snapshotId: 'snap-keyword-normalized',
      keyword: '7.8 upgrade',
      maxBytes: 256,
    })

    expect(result.matched).toBe(true)
    expect(result.text).toContain('Upgrade')
  })

  it('extracts CSV logical rows with quoted newlines and optional headers', () => {
    const raw = 'name,note\nalpha,"line one\nline two"\nbeta,plain'

    const rows = extractStructuredRange({
      rawContent: raw,
      contentKind: 'csv',
      snapshotId: 'snap-csv',
      lineStart: 2,
      lineEnd: 2,
      includeHeader: true,
      maxBytes: 256,
    })

    expect(rows).toMatchObject({
      matched: true,
      range: { unit: 'rows', start: 2, end: 2, total: 3 },
      truncated: false,
    })
    expect(rows.text).toBe('name,note\nalpha,"line one\nline two"')

    const outOfBounds = extractStructuredRange({
      rawContent: raw,
      contentKind: 'csv',
      snapshotId: 'snap-csv',
      lineStart: 4,
      lineEnd: 4,
      maxBytes: 256,
    })
    expect(outOfBounds).toMatchObject({
      matched: false,
      reason: 'row-range-out-of-bounds',
    })
  })

  it('extracts XML paths and reports misses', () => {
    const raw =
      '<catalog><book id="1"><title>One</title></book><book id="2"><title>Two</title></book></catalog>'

    const result = extractStructuredRange({
      rawContent: raw,
      contentKind: 'xml',
      snapshotId: 'snap-xml',
      xmlPath: '/catalog/book[1]/title',
      maxBytes: 256,
    })
    expect(result).toMatchObject({
      matched: true,
      path: '/catalog/book[1]/title',
      text: '<title>Two</title>',
      truncated: false,
    })
    expect(result.recoveryRef).toContain('snapshot:snap-xml#xml=')

    const missing = extractStructuredRange({
      rawContent: raw,
      contentKind: 'xml',
      snapshotId: 'snap-xml',
      xmlPath: '/catalog/book[9]',
      maxBytes: 256,
    })
    expect(missing).toMatchObject({ matched: false, reason: 'xml-path-no-match' })
  })

  it('truncates long text and returns an explicit continuation range', () => {
    const raw = 'x'.repeat(100)
    const result = extractStructuredRange({
      rawContent: raw,
      contentKind: 'text',
      snapshotId: 'snap-long',
      maxBytes: 30,
    })

    expect(result).toMatchObject({
      matched: true,
      text: 'x'.repeat(30),
      range: { unit: 'bytes', start: 0, end: 100, total: 100 },
      truncated: true,
      hasMore: true,
      nextRange: { unit: 'bytes', start: 30, end: 100, total: 100 },
    })
    expect(result.nextRecoveryRef).toBe('snapshot:snap-long#bytes=30-100')
  })
})
