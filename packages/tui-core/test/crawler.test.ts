import { describe, expect, it } from 'vitest'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import { WebFetchClient } from '@crawler-agent/tools-webfetch/index.js'
import { crawlerPreset } from '@crawler-agent/crawler-agent/index.js'
import { createMiniHarness } from '../src/index.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

function pageResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

describe('crawler agent integration', () => {
  it('runs crawl_site through the agent loop and returns the report to the model', async () => {
    const calls: string[] = []
    const client = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async (input) => {
        const url = String(input)
        calls.push(url)
        return url === 'https://example.com/'
          ? pageResponse('<title>Root</title><a href="/child">Child</a>')
          : pageResponse('<title>Child</title><p>Child page</p>')
      },
    })
    const harness = await createMiniHarness({
      provider: createMockProvider({
        toolCall: {
          id: 'crawl-1',
          name: 'crawl_site',
          arguments: {
            goal: 'inspect example',
            seedUrl: 'https://example.com/',
            maxPages: 2,
            maxDepth: 1,
          },
        },
        finalAnswer: ({ toolResults }) => `crawl complete: ${toolResults[0]}`,
      }),
      plugins: [crawlerPreset({ client, policy: { minIntervalMs: 0 } })],
    })

    try {
      expect(harness.registry.get('crawl_site')).toBeDefined()
      const result = await harness.run('inspect https://example.com/')

      expect(result.status).toBe('completed')
      expect(calls).toEqual(['https://example.com/', 'https://example.com/child'])
      expect(result.toolCalls[0]?.result.isError).toBeUndefined()
      expect(result.toolCalls[0]?.durationMs).toBeLessThan(5000)
      expect(result.answer).toContain('crawl complete:')
      expect(result.answer).toContain('"pagesAttempted": 2')
      expect(result.answer).toContain('"status": "completed"')
    } finally {
      await harness.dispose()
    }
  })
})
