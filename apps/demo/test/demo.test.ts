import { describe, expect, it, vi } from 'vitest'
import { DuckDuckGoClient } from '@crawler-agent/tools-websearch/index.js'
import { runDemo } from '../src/index.js'

const reproducibleSearchResponse = () =>
  new Response(
    JSON.stringify({
      RelatedTopics: [
        {
          FirstURL: 'https://example.com/nodejs-crawler',
          Text: 'Node.js crawler guide - reproducible example',
        },
      ],
    }),
    { headers: { 'content-type': 'application/json' } },
  )

describe('demo application', () => {
  it('runs a reproducible offline tool-call loop', async () => {
    const fetchImpl = vi.fn().mockImplementation(reproducibleSearchResponse)
    const result = await runDemo(new DuckDuckGoClient({ fetchImpl }))

    expect(result.status).toBe('completed')
    expect(result.steps).toBe(2)
    expect(result.answer).toContain('https://example.com/nodejs-crawler')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
