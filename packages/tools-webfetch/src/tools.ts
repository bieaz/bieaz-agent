import type { ToolDefinition } from '@crawler-agent/core/index.js'
import type { WebFetchClient } from './client.js'
import { extractContent } from './extract.js'
import { parseLinks } from './parse.js'

export function createFetchPageTool(client: WebFetchClient): ToolDefinition {
  return {
    name: 'fetch_page',
    description: 'Fetch a web page and return its final URL, metadata, and HTML body.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The URL to fetch.' },
        maxBytes: { type: 'integer', minimum: 1, description: 'Maximum response size in bytes.' },
        timeoutMs: { type: 'integer', minimum: 1, description: 'Request timeout in milliseconds.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async execute(input) {
      const page = await client.fetchPage({
        url: String(input.url),
        ...(typeof input.maxBytes === 'number' ? { maxBytes: input.maxBytes } : {}),
        ...(typeof input.timeoutMs === 'number' ? { timeoutMs: input.timeoutMs } : {}),
      })
      return { content: JSON.stringify(page, null, 2) }
    },
  }
}

export function createParseLinksTool(): ToolDefinition {
  return {
    name: 'parse_links',
    description:
      'Parse links from an HTML document and optionally resolve them against a base URL.',
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'The HTML document to parse.' },
        baseUrl: { type: 'string', description: 'Optional base URL for resolving relative links.' },
      },
      required: ['html'],
      additionalProperties: false,
    },
    async execute(input) {
      const links = parseLinks({
        html: String(input.html),
        ...(typeof input.baseUrl === 'string' ? { baseUrl: input.baseUrl } : {}),
      })
      return { content: JSON.stringify(links, null, 2) }
    },
  }
}

export function createExtractContentTool(): ToolDefinition {
  return {
    name: 'extract_content',
    description: 'Extract readable text from an HTML document or from a CSS selector.',
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'The HTML document to parse.' },
        selector: { type: 'string', description: 'Optional CSS selector.' },
      },
      required: ['html'],
      additionalProperties: false,
    },
    async execute(input) {
      const content = extractContent({
        html: String(input.html),
        ...(typeof input.selector === 'string' ? { selector: input.selector } : {}),
      })
      return { content }
    },
  }
}
