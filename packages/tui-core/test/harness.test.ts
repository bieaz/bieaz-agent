import { describe, expect, it } from 'vitest'
import { DuckDuckGoClient } from '@crawler-agent/tools-websearch/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import { createMiniHarness } from '../src/index.js'

describe('mini harness', () => {
  it('installs the websearch preset and completes the mock tool loop', async () => {
    const harness = createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: '1', name: 'websearch', arguments: { query: 'test' } },
        finalAnswer: ({ toolResults }) => `done: ${toolResults[0]}`,
      }),
      webSearch: new DuckDuckGoClient({
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              RelatedTopics: [{ FirstURL: 'https://example.com', Text: 'Example' }],
            }),
            { headers: { 'content-type': 'application/json' } },
          ),
      }),
    })
    expect(harness.registry.get('websearch')).toBeDefined()
    const result = await harness.run('search')
    expect(result.status).toBe('completed')
    expect(result.answer).toContain('done:')
  })
})
