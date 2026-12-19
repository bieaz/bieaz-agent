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
