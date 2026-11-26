import { describe, expect, it } from 'vitest'
import { DuckDuckGoClient, webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import { createMiniHarness } from '../src/index.js'

describe('mini harness', () => {
  it('installs plugins through the runtime context and completes the mock tool loop', async () => {
    const harness = createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: '1', name: 'websearch', arguments: { query: 'test' } },
        finalAnswer: ({ toolResults }) => `done: ${toolResults[0]}`,
      }),
      plugins: [
        webSearchPreset({
          client: new DuckDuckGoClient({
            fetchImpl: async () =>
              new Response(
                JSON.stringify({
                  RelatedTopics: [{ FirstURL: 'https://example.com', Text: 'Example' }],
                }),
                { headers: { 'content-type': 'application/json' } },
              ),
          }),
        }),
      ],
    })
    expect(harness.registry.get('websearch')).toBeDefined()
    const result = await harness.run('search')
    expect(result.status).toBe('completed')
    expect(result.answer).toContain('done:')
  })

  it('registers the harness-owned tool registry exactly once', () => {
    const harness = createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: '1', name: 'noop', arguments: {} },
        finalAnswer: () => 'done',
      }),
    })
    expect(harness.registry).toBeDefined()
    expect(() =>
      harness.registry.register({
        name: 'websearch',
        description: '',
        parameters: { type: 'object' },
        execute: () => ({ content: '' }),
      }),
    ).not.toThrow()
    expect(() =>
      harness.registry.register({
        name: 'websearch',
        description: '',
        parameters: { type: 'object' },
        execute: () => ({ content: '' }),
      }),
    ).toThrowError('tool already registered: websearch')
  })
})
