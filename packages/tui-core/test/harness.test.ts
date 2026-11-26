import { describe, expect, it, vi } from 'vitest'
import { DuckDuckGoClient, webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import { createMiniHarness } from '../src/index.js'

describe('mini harness', () => {
  it('installs plugins through the runtime context and completes the mock tool loop', async () => {
    const harness = await createMiniHarness({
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
    await harness.dispose()
  })

  it('disposes the runtime context', async () => {
    const dispose = vi.fn()
    const harness = await createMiniHarness({
      provider: createMockProvider({
        toolCall: { id: '1', name: 'noop', arguments: {} },
        finalAnswer: () => 'done',
      }),
      plugins: [
        {
          name: 'custom',
          async install() {
            // No service required for this test.
          },
          dispose,
        },
      ],
    })
    await harness.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})
