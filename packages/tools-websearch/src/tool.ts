import {
  createBudgetExhaustedToolResult,
  createDuplicateToolResult,
} from '@crawler-agent/core/index.js'
import type { ToolDefinition } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from './types.js'

export function createWebSearchTool(client: WebSearchClient): ToolDefinition {
  return {
    name: 'websearch',
    description: 'Search the public web and return titles, URLs, and short snippets.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query.' },
        maxResults: { type: 'integer', description: 'Maximum results, between 1 and 10.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    async execute(input, context) {
      const query = typeof input.query === 'string' ? input.query : ''
      if (!query.trim()) {
        return { content: 'query must not be blank', isError: true }
      }
      if (context?.runState !== undefined) {
        const claim = context.runState.claimSearch(query)
        if (claim.status === 'duplicate') {
          return createDuplicateToolResult(claim)
        }
        if (claim.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(claim)
        }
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
        sources: output.results.map((item, index) => ({
          sourceId: item.sourceId ?? item.url,
          title: item.title,
          url: item.url,
          ...(item.domain === undefined ? {} : { domain: item.domain }),
          ...(item.provider === undefined ? {} : { provider: item.provider }),
          ...(item.snippet === undefined ? {} : { snippet: item.snippet }),
          ...(item.rankingScore !== undefined
            ? { score: item.rankingScore }
            : item.score !== undefined
              ? { score: item.score }
              : {}),
          rank: item.rank ?? index + 1,
        })),
        ...(output.diagnostics === undefined ? {} : { diagnostics: output.diagnostics }),
      }
    },
  }
}
