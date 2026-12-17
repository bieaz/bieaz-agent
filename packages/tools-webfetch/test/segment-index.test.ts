import { describe, expect, it } from 'vitest'
import { buildSegmentIndex, recoverSegmentHtml, type SegmentKind } from '../src/segment-index.js'

const RICH_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>Deep research article</title>
    <meta name="description" content="A detailed description" />
    <meta property="og:title" content="Open graph title" />
    <link rel="canonical" href="https://example.com/article" />
    <script>const hiddenScriptText = 'SHOULD_NOT_APPEAR_IN_PREVIEW'</script>
    <style>.hiddenStyle { color: red }</style>
  </head>
  <body>
    <nav aria-label="Main navigation">
      <a href="/home">Home</a>
      <a href="/about">About</a>
    </nav>
    <main>
      <article>
        <h1>Research title</h1>
        <h2>Method</h2>
        <p>中文正文和 English body with a unique marker BODY-MARKER.</p>
        <table>
          <tr><th>Metric</th><th>Value</th></tr>
          <tr><td>Recall</td><td>97%</td></tr>
        </table>
        <ul>
          <li>List item alpha</li>
          <li>List item beta</li>
        </ul>
        <section id="footnotes">
          <h2>Footnotes</h2>
          <p>Footnote marker FN-1.</p>
        </section>
        <section id="appendix">
          <h2>Appendix</h2>
          <p>Appendix marker APP-1.</p>
        </section>
      </article>
    </main>
    <nav aria-label="Pagination">
      <a rel="next" href="/article?page=2">Next page</a>
    </nav>
  </body>
</html>`

describe('segment index', () => {
  it('indexes all required page regions with UTF-8 byte ranges and stable ids', () => {
    const first = buildSegmentIndex({ html: RICH_HTML, snapshotId: 'snap_test' })
    const second = buildSegmentIndex({ html: RICH_HTML, snapshotId: 'snap_test' })

    const expectedKinds: readonly SegmentKind[] = [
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
    ]
    for (const kind of expectedKinds) {
      expect(first.byKind[kind]).toBeGreaterThan(0)
      expect(first.segments.some((segment) => segment.kind === kind)).toBe(true)
    }

    expect(first.segments.map((segment) => segment.id)).toEqual(
      second.segments.map((segment) => segment.id),
    )

    const totalBytes = Buffer.byteLength(RICH_HTML, 'utf8')
    for (const segment of first.segments) {
      expect(segment.id).not.toBe('')
      expect(segment.byteStart).toBeGreaterThanOrEqual(0)
      expect(segment.byteEnd).toBeGreaterThan(segment.byteStart)
      expect(segment.byteEnd).toBeLessThanOrEqual(totalBytes)
      expect(segment.confidence).toBeGreaterThan(0)
      expect(segment.confidence).toBeLessThanOrEqual(1)
      expect(segment.recoveryRef).toBe(`snapshot:snap_test#segment=${segment.id}`)
    }
    expect(new Set(first.segments.map((segment) => segment.id)).size).toBe(first.segments.length)

    const table = first.segments.find((segment) => segment.kind === 'table')
    const footnote = first.segments.find((segment) => segment.kind === 'footnote')
    const appendix = first.segments.find((segment) => segment.kind === 'appendix')
    const body = first.segments.find(
      (segment) => segment.kind === 'body' && segment.preview?.includes('BODY-MARKER') === true,
    )
    const methodHeading = first.segments.find(
      (segment) => segment.kind === 'heading' && segment.preview?.includes('Method') === true,
    )
    const pagination = first.segments.find((segment) => segment.kind === 'pagination')

    expect(table).toBeDefined()
    expect(recoverSegmentHtml(RICH_HTML, table!)).toContain('<table>')
    expect(recoverSegmentHtml(RICH_HTML, table!)).toContain('97%')
    expect(footnote).toBeDefined()
    expect(recoverSegmentHtml(RICH_HTML, footnote!)).toContain('Footnote marker FN-1')
    expect(appendix).toBeDefined()
    expect(recoverSegmentHtml(RICH_HTML, appendix!)).toContain('Appendix marker APP-1')
    expect(body).toBeDefined()
    expect(recoverSegmentHtml(RICH_HTML, body!)).toContain('中文正文')
    expect(methodHeading?.headingLevel).toBe(2)
    expect(pagination).toBeDefined()
    expect(recoverSegmentHtml(RICH_HTML, pagination!)).toContain('Next page')
  })

  it('keeps script and style text out of segment previews', () => {
    const index = buildSegmentIndex({ html: RICH_HTML, snapshotId: 'snap_test' })

    expect(index.segments.every((segment) => !segment.preview?.includes('SHOULD_NOT_APPEAR'))).toBe(
      true,
    )
    expect(index.segments.every((segment) => !segment.preview?.includes('hiddenStyle'))).toBe(true)
  })

  it('invariants the byKind counts against the segment list', () => {
    const index = buildSegmentIndex({ html: RICH_HTML, snapshotId: 'snap_test' })

    for (const [kind, count] of Object.entries(index.byKind)) {
      expect(index.segments.filter((segment) => segment.kind === kind)).toHaveLength(count)
    }
  })
})
