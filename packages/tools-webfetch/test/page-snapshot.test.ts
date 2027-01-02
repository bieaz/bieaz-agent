import { describe, expect, it, vi } from 'vitest'
import { PageSnapshotCache } from '../src/page-snapshot.js'
import type { FetchedPage } from '../src/types.js'

function fetchedPage(url: string, body = '<main><h1>Title</h1><p>Body</p></main>'): FetchedPage {
  return {
    finalUrl: url,
    status: 200,
    contentType: 'text/html; charset=utf-8',
    contentLength: Buffer.byteLength(body, 'utf8'),
    body,
    html: body,
    text: 'Title Body',
    links: [],
    artifactRef: 'webfetch:sha256:test',
    redirects: [],
  }
}

describe('PageSnapshotCache', () => {
  it('reuses one normalized-URL snapshot and coalesces concurrent loads', async () => {
    const cache = new PageSnapshotCache({ maxEntries: 4, maxBytes: 10_000 })
    const loader = vi.fn(async (request: { url: string }) => fetchedPage(request.url))

    const [first, second] = await Promise.all([
      cache.getOrFetch({ url: 'https://EXAMPLE.com:443/article#first' }, loader),
      cache.getOrFetch({ url: 'https://example.com/article#second' }, loader),
    ])

    expect(loader).toHaveBeenCalledTimes(1)
    expect(first.snapshotId).toBe(second.snapshotId)
    expect(first.snapshotId).toMatch(/^snap_/)

    const third = await cache.getOrFetch({ url: 'https://example.com/article#third' }, loader)
    expect(third.snapshotId).toBe(first.snapshotId)
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('includes the fetch strategy in the snapshot key', async () => {
    const cache = new PageSnapshotCache({ maxEntries: 4, maxBytes: 10_000 })
    const loader = vi.fn(async (request: { url: string }) => fetchedPage(request.url))

    const first = await cache.getOrFetch(
      { url: 'https://example.com/article', maxBytes: 1_000 },
      loader,
    )
    const second = await cache.getOrFetch(
      { url: 'https://example.com/article', maxBytes: 2_000 },
      loader,
    )

    expect(first.snapshotId).not.toBe(second.snapshotId)
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('evicts least-recently-used snapshots by entry and byte bounds', async () => {
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 10_000 })
    const loader = vi.fn(async (request: { url: string }) =>
      fetchedPage(request.url, `<p>${request.url}</p>`),
    )

    const first = await cache.getOrFetch({ url: 'https://example.com/a' }, loader)
    const second = await cache.getOrFetch({ url: 'https://example.com/b' }, loader)
    expect(cache.get(first.snapshotId)).toBeDefined()
    const third = await cache.getOrFetch({ url: 'https://example.com/c' }, loader)

    expect(cache.get(second.snapshotId)).toBeUndefined()
    expect(cache.get(first.snapshotId)).toBeDefined()
    expect(cache.get(third.snapshotId)).toBeDefined()
    expect(cache.statistics().entries).toBe(2)

    const byteBound = new PageSnapshotCache({ maxEntries: 10, maxBytes: 120 })
    await byteBound.getOrFetch({ url: 'https://example.com/a' }, async () =>
      fetchedPage('https://example.com/a', `<p>${'a'.repeat(80)}</p>`),
    )
    await byteBound.getOrFetch({ url: 'https://example.com/b' }, async () =>
      fetchedPage('https://example.com/b', `<p>${'b'.repeat(80)}</p>`),
    )
    expect(byteBound.statistics().bytes).toBeLessThanOrEqual(120)
    expect(byteBound.statistics().entries).toBe(1)
  })

  it('recovers raw HTML and indexed segments only on demand', async () => {
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 10_000 })
    const html =
      '<main><h1>Title</h1><p>Body text</p><table><tr><td>Cell value</td></tr></table></main>'
    const snapshot = await cache.getOrFetch({ url: 'https://example.com/article' }, async () =>
      fetchedPage('https://example.com/article', html),
    )
    const table = snapshot.segmentIndex.segments.find((segment) => segment.kind === 'table')

    expect(table).toBeDefined()
    expect(cache.getRawHtml(snapshot.snapshotId)).toBe(html)
    expect(cache.resolveRecoveryRef(table!.recoveryRef)).toMatchObject({
      snapshot: expect.objectContaining({ snapshotId: snapshot.snapshotId }),
      segment: expect.objectContaining({ id: table!.id }),
      html: expect.stringContaining('Cell value'),
    })

    cache.clear()
    expect(cache.getRawHtml(snapshot.snapshotId)).toBeUndefined()
    expect(cache.statistics()).toMatchObject({ entries: 0, bytes: 0 })
  })

  it('exposes raw content for structured snapshots without changing raw HTML compatibility', async () => {
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 10_000 })
    const raw = JSON.stringify({ version: 'v22.0.0' })
    const page: FetchedPage = {
      finalUrl: 'https://nodejs.org/dist/index.json',
      status: 200,
      contentType: 'application/json; charset=utf-8',
      contentLength: Buffer.byteLength(raw, 'utf8'),
      body: raw,
      text: JSON.stringify({ version: 'v22.0.0' }, null, 2),
      links: [],
      redirects: [],
    }
    const snapshot = await cache.getOrFetch(
      { url: 'https://nodejs.org/dist/index.json' },
      async () => page,
    )

    expect(cache.getRawContent(snapshot.snapshotId)).toBe(raw)
    expect(cache.getRawHtml(snapshot.snapshotId)).toBe(raw)
  })

  it('resolves the snapshot index recovery reference', async () => {
    const cache = new PageSnapshotCache({ maxEntries: 2, maxBytes: 10_000 })
    const snapshot = await cache.getOrFetch({ url: 'https://example.com/article' }, async () =>
      fetchedPage('https://example.com/article'),
    )

    expect(cache.resolveRecoveryRef(`snapshot:${snapshot.snapshotId}#index`)).toMatchObject({
      kind: 'index',
      snapshot: expect.objectContaining({ snapshotId: snapshot.snapshotId }),
    })
  })
})

describe('H5 snapshot cache capacity', () => {
  it('retains at least a full high-recall fetch set by default', async () => {
    const cache = new PageSnapshotCache()
    const snapshots = []
    for (let index = 0; index < 5; index++) {
      snapshots.push(
        await cache.getOrFetch({ url: `https://example.com/${index}` }, (request) =>
          Promise.resolve(fetchedPage(request.url, `<p>page ${index}</p>`)),
        ),
      )
    }
    expect(snapshots.every((snapshot) => cache.get(snapshot.snapshotId) !== undefined)).toBe(true)
  })
})
