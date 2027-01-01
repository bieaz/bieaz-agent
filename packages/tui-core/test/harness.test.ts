import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SYSTEM_PROMPT } from '@crawler-agent/core/index.js'
import { DuckDuckGoClient, webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import { WebFetchClient, webFetchPreset } from '@crawler-agent/tools-webfetch/index.js'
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

  it('filters exposed tools through the toolNames allowlist', async () => {
    const harness = await createMiniHarness({
      provider: createMockProvider({ finalAnswer: () => 'done' }),
      plugins: [
        webSearchPreset({
          client: new DuckDuckGoClient({
            fetchImpl: async () =>
              new Response(JSON.stringify({ RelatedTopics: [] }), {
                headers: { 'content-type': 'application/json' },
              }),
          }),
        }),
        webFetchPreset({
          client: new WebFetchClient({
            fetchImpl: async () => new Response('<html><body>ok</body></html>'),
            resolveHostname: async () => [{ address: '93.184.216.34', family: 4 }],
          }),
        }),
      ],
      toolNames: ['websearch', 'fetch_page'],
    })

    try {
      expect(harness.registry.list().map((tool) => tool.name)).toEqual(['websearch', 'fetch_page'])
      expect(harness.registry.get('parse_links')).toBeUndefined()
    } finally {
      await harness.dispose()
    }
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

  it('keeps DEFAULT_SYSTEM_PROMPT for non-TUI mini harnesses', async () => {
    const prompts: string[] = []
    const harness = await createMiniHarness({
      provider: {
        async request(request) {
          const systemMessage = request.messages.find((message) => message.role === 'system')
          if (systemMessage?.role === 'system') {
            prompts.push(systemMessage.content)
          }
          return { type: 'final', content: 'done' }
        },
      },
    })

    try {
      await harness.run('plain harness prompt')
    } finally {
      await harness.dispose()
    }

    expect(prompts).toEqual([DEFAULT_SYSTEM_PROMPT])
  })
})
