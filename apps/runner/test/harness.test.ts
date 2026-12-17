import { describe, expect, it } from 'vitest'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createRunnerHarness } from '../src/harness.js'

const searchClient: WebSearchClient = {
  async search(input) {
    return {
      provider: 'test',
      query: input.query,
      results: [{ title: 'Result', url: 'https://example.org/result', snippet: 'Snippet' }],
    }
  },
}

describe('Runner harness', () => {
  it('registers headless search and crawler tools and completes one run', async () => {
    const harness = await createRunnerHarness({
      provider: createMockProvider({
        toolCall: {
          id: 'search-1',
          name: 'websearch',
          arguments: { query: 'example query' },
        },
        finalAnswer: () => 'final answer',
      }),
      searchClient,
    })

    try {
      expect(harness.registry.list().map((tool) => tool.name)).toEqual([
        'websearch',
        'fetch_page',
        'parse_links',
        'extract_content',
        'crawl_site',
      ])
      const result = await harness.run('search for an example')
      expect(result.status).toBe('completed')
      expect(result.answer).toBe('final answer')
      expect(result.toolCalls).toHaveLength(1)
    } finally {
      await harness.dispose()
    }
  })

  it('allows enough steps for research that needs several tool turns', async () => {
    const script = Array.from({ length: 9 }, (_, index) => ({
      response: {
        type: 'tool-calls' as const,
        toolCalls: [
          {
            id: `search-${index}`,
            name: 'websearch',
            arguments: { query: `query ${index}` },
          },
        ],
      },
    }))
    script.push({
      response: {
        type: 'final' as const,
        content: 'completed after a long research loop',
      },
    })
    const harness = await createRunnerHarness({
      provider: createMockProvider({ script }),
      searchClient,
    })

    try {
      const result = await harness.run('research repeatedly')
      expect(result.status).toBe('completed')
      expect(result.answer).toBe('completed after a long research loop')
      expect(result.steps).toBe(10)
    } finally {
      await harness.dispose()
    }
  })
})
