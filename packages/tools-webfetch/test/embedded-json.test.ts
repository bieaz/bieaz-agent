import { describe, expect, it, vi } from 'vitest'
import { createToolExecutor, createToolRegistry } from '@crawler-agent/core/index.js'
import { createExtractContentTool, createFetchPageTool, WebFetchClient } from '../src/index.js'
import { PageSnapshotCache } from '../src/page-snapshot.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function htmlResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

describe('embedded JSON extraction', () => {
  it('extracts projected JSON-LD fields from one HTML snapshot without refetching', async () => {
    const html = `<html><head><script type="application/ld+json">
      {"@type":"MedicalWebPage","name":"COVID-19","author":{"name":"NHS website"},"genre":["Condition"],"hasPart":[{"text":"large section"}]}
    </script></head><body><main><p>COVID-19 information</p></main></body></html>`
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse(html))
    const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
    const cache = new PageSnapshotCache()
    const registry = createToolRegistry()
    registry.register(createFetchPageTool(client, { snapshotCache: cache }))
    registry.register(createExtractContentTool(cache))
    const executor = createToolExecutor(registry)

    const fetched = await executor.execute({
      id: 'fetch-json-ld',
      name: 'fetch_page',
      arguments: { url: 'https://example.com/covid' },
    })
    const payload = JSON.parse(fetched.result.content) as Record<string, any>
    const extracted = await executor.execute({
      id: 'extract-json-ld',
      name: 'extract_content',
      arguments: {
        snapshotId: payload.snapshotId,
        embeddedJson: 'json-ld',
        fields: ['@type', 'name', 'author', 'genre'],
      },
    })
    const body = JSON.parse(extracted.result.content) as Record<string, any>

    expect(extracted.result.isError).toBeUndefined()
    expect(body).toMatchObject({ matched: true, contentKind: 'json' })
    expect(JSON.parse(body.text)).toEqual({
      '@type': 'MedicalWebPage',
      name: 'COVID-19',
      author: { name: 'NHS website' },
      genre: ['Condition'],
    })
    expect(extracted.result.diagnostics).toMatchObject({
      embeddedJson: 'json-ld',
      embeddedJsonBlockCount: 1,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('supports __NEXT_DATA__ paths and multiple JSON-LD blocks', async () => {
    const registry = createToolRegistry()
    registry.register(createExtractContentTool())
    const executor = createToolExecutor(registry)

    const nextData = await executor.execute({
      id: 'extract-next-data',
      name: 'extract_content',
      arguments: {
        html: '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"name":"Next Page"}}}</script>',
        embeddedJson: 'next-data',
        jsonPath: '$.props.pageProps.name',
      },
    })
    expect(nextData.result.isError).toBeUndefined()
    expect(JSON.parse(nextData.result.content)).toMatchObject({ text: 'Next Page' })

    const multiple = await executor.execute({
      id: 'extract-multiple-json-ld',
      name: 'extract_content',
      arguments: {
        html: '<script type="application/ld+json">{"name":"first"}</script><script type="application/ld+json">{"name":"second"}</script>',
        embeddedJson: 'json-ld',
        jsonPath: '$[1].name',
      },
    })
    expect(multiple.result.isError).toBeUndefined()
    expect(JSON.parse(multiple.result.content)).toMatchObject({
      matched: true,
      text: 'second',
    })
  })

  it('returns structured failures for missing and malformed embedded JSON', async () => {
    const registry = createToolRegistry()
    registry.register(createExtractContentTool())
    const executor = createToolExecutor(registry)

    const missing = await executor.execute({
      id: 'missing-json-ld',
      name: 'extract_content',
      arguments: {
        html: '<html><body>no embedded data</body></html>',
        embeddedJson: 'json-ld',
      },
    })
    expect(missing.result).toMatchObject({ isError: true, errorCode: 'not-found' })
    expect(JSON.parse(missing.result.content)).toMatchObject({
      matched: false,
      reason: 'embedded-json-not-found',
    })

    const malformed = await executor.execute({
      id: 'malformed-json-ld',
      name: 'extract_content',
      arguments: {
        html: '<script type="application/ld+json">{bad json</script>',
        embeddedJson: 'json-ld',
      },
    })
    expect(malformed.result).toMatchObject({ isError: true, errorCode: 'invalid-input' })
    expect(JSON.parse(malformed.result.content)).toMatchObject({
      matched: false,
      reason: 'invalid-embedded-json',
    })
  })
})
