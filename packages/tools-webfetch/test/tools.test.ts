import { describe, expect, it } from 'vitest'
import { createToolExecutor, createToolRegistry } from '@crawler-agent/core/index.js'
import {
  createExtractContentTool,
  createParseLinksTool,
  extractContent,
  parseLinks,
  WebFetchClient,
  webFetchPreset,
} from '../src/index.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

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
})
