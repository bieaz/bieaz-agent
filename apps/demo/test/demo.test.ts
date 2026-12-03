import { describe, expect, it, vi } from 'vitest'
import { DuckDuckGoClient } from '@crawler-agent/tools-websearch/index.js'
import {
  createOfflineDemoSearchClient,
  createReproducibleSearchResponse,
  runDemo,
} from '../src/index.js'

describe('demo application', () => {
  it('runs a reproducible offline tool-call loop', async () => {
    const fetchImpl = vi.fn().mockImplementation(() => createReproducibleSearchResponse())
    const result = await runDemo(new DuckDuckGoClient({ fetchImpl }))

    expect(result.status).toBe('completed')
    expect(result.steps).toBe(2)
    expect(result.answer).toContain('https://example.com/nodejs-crawler')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('creates an offline search client without real network access', async () => {
    const result = await runDemo(createOfflineDemoSearchClient())

    expect(result.status).toBe('completed')
    expect(result.steps).toBe(2)
    expect(result.answer).toContain('https://example.com/nodejs-crawler')
  })
})
