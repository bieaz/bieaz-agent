import type { ToolDefinition } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from './types.js'

export function createWebSearchTool(client: WebSearchClient): ToolDefinition {
  return {
    name: 'websearch',
    description: 'Search the public web and return titles, URLs, and short snippets.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query.' },
        maxResults: { type: 'integer', description: 'Maximum results, between 1 and 10.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    async execute(input) {
      const query = typeof input.query === 'string' ? input.query : ''
      if (!query.trim()) {
        return { content: 'query must not be blank', isError: true }
      }
      const maxResults =
        typeof input.maxResults === 'number' && Number.isFinite(input.maxResults)
          ? input.maxResults
          : 5
      const output = await client.search({ query, maxResults })
      const content = JSON.stringify(output, null, 2)
      return {
        content,
        rawResultBytes: Buffer.byteLength(content, 'utf8'),
        providerContextBytes: Buffer.byteLength(content, 'utf8'),
        truncated: false,
        terminationReason: 'completed',
        artifactRefs: [],
        ...(output.diagnostics === undefined ? {} : { diagnostics: output.diagnostics }),
      }
    },
  }
}
