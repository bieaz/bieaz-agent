import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LlmRequest, Provider } from '@crawler-agent/core/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import { createJsonlRunStore } from '@crawler-agent/run-store/index.js'
import type { WebFetchClient } from '@crawler-agent/tools-webfetch/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createRunnerHarness } from '../src/harness.js'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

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
      budgetProfile: { name: 'high-recall', maxRetrievalRounds: 12 },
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

  it('applies the high-recall budget and retrieval prompt to the RunStore trace', async () => {
    const traceDirectory = await mkdtemp(join(tmpdir(), 'crawler-runner-harness-'))
    temporaryDirectories.push(traceDirectory)
    const prompts: string[] = []
    const runStore = createJsonlRunStore({ rootDir: traceDirectory })
    const harness = await createRunnerHarness({
      provider: {
        async request(request) {
          const systemMessage = request.messages.find((message) => message.role === 'system')
          if (systemMessage?.role === 'system') {
            prompts.push(systemMessage.content)
          }
          return { type: 'final', content: 'profile answer' }
        },
      },
      searchClient,
      runStore,
      budgetProfile: 'high-recall',
      maxSteps: 5,
      toolTimeoutMs: 12_000,
    })

    try {
      const result = await harness.run('verify profile wiring')
      expect(result.status).toBe('completed')
      const trace = await runStore.loadTrace(result.runId)
      expect(trace.budget).toMatchObject({
        profile: 'high-recall',
        limits: { maxSearches: 16 },
        toolProfile: { maxSearchTimeoutMs: 20_000, maxFetchTimeoutMs: 20_000 },
      })
      expect(prompts).toHaveLength(1)
      const prompt = prompts[0]?.toLowerCase() ?? ''
      expect(prompt).toContain('only evidence returned by tools')
      expect(prompt).toContain('summaries are leads')
      expect(prompt).toContain('original source')
      expect(prompt).toContain('do not expose credentials')
    } finally {
      await harness.dispose()
    }
  })

  it('applies core tool-history projection on the Runner path while preserving the stored session', async () => {
    const traceDirectory = await mkdtemp(join(tmpdir(), 'crawler-runner-projection-'))
    temporaryDirectories.push(traceDirectory)
    const runStore = createJsonlRunStore({ rootDir: traceDirectory })
    const deepBody = [
      '<h1>Page Title</h1>',
      `<p>${'filler '.repeat(600)}</p>`,
      '<h2>Deep Section</h2>',
      `<p>DEEP-SECTION-PREFIX ${'detail '.repeat(180)}EXTRACT-HISTORY-MARKER ${'tail '.repeat(20)}</p>`,
    ].join('')
    const fetchClient = {
      async fetchPage(input: { readonly url: string }) {
        return {
          finalUrl: input.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: `<html><body><main>${deepBody}</main></body></html>`,
          redirects: [],
        }
      },
    } as unknown as WebFetchClient
    const requests: LlmRequest[] = []
    let step = 0
    const provider: Provider = {
      async request(request) {
        requests.push({ ...request, messages: structuredClone(request.messages) })
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'fetch-1',
                name: 'fetch_page',
                arguments: { url: 'https://example.com/deep-page' },
              },
            ],
          }
        }
        if (step === 2) {
          const toolMessages = request.messages.filter((message) => message.role === 'tool')
          const lastTool = toolMessages.at(-1)
          const payload = JSON.parse(lastTool?.content ?? '{}') as { snapshotId?: string }
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'extract-1',
                name: 'extract_content',
                arguments: { snapshotId: payload.snapshotId, heading: 'Deep Section' },
              },
            ],
          }
        }
        if (step === 3) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'search-2', name: 'websearch', arguments: { query: 'followup' } }],
          }
        }
        return { type: 'final', content: 'runner projection answer' }
      },
    }
    const harness = await createRunnerHarness({
      provider,
      searchClient,
      fetchClient,
      runStore,
    })

    try {
      const result = await harness.run('inspect a large page')
      expect(result.status).toBe('completed')
      expect(requests).toHaveLength(4)
      const fourthRequest = JSON.stringify(requests[3]?.messages ?? [])
      const projectedExtract = requests[3]?.messages.find(
        (message) => message.role === 'tool' && message.name === 'extract_content',
      )
      expect(projectedExtract?.content).toContain('"projected":true')
      expect(fourthRequest).toContain('DEEP-SECTION-PREFIX')
      expect(fourthRequest).not.toContain('EXTRACT-HISTORY-MARKER')
      const stored = await runStore.loadRun(result.runId)
      expect(JSON.stringify(stored.session.messages())).toContain('EXTRACT-HISTORY-MARKER')
    } finally {
      await harness.dispose()
    }
  })

  it('uses the H4 profile fetch timeout instead of the old 12 second runner cap', async () => {
    const fetchTimeouts: number[] = []
    const fetchClient = {
      async fetchPage(input: { readonly url: string; readonly timeoutMs?: number }) {
        fetchTimeouts.push(input.timeoutMs ?? -1)
        return {
          finalUrl: input.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<html><body><main><p>ok</p></main></body></html>',
          redirects: [],
        }
      },
    } as unknown as WebFetchClient
    const harness = await createRunnerHarness({
      provider: createMockProvider({
        toolCall: {
          id: 'fetch-timeout-1',
          name: 'fetch_page',
          arguments: { url: 'https://example.com/' },
        },
        finalAnswer: () => 'fetched',
      }),
      searchClient,
      fetchClient,
    })

    try {
      const result = await harness.run('fetch one page')
      expect(result.status).toBe('completed')
      expect(fetchTimeouts).toEqual([15_000])
    } finally {
      await harness.dispose()
    }
  })

  describe('H5 Runner tool filtering', () => {
    it('exposes only the configured retrieval tools when toolNames is provided', async () => {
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
        toolNames: ['websearch', 'fetch_page', 'extract_content'],
      })
      try {
        expect(harness.registry.list().map((tool) => tool.name)).toEqual([
          'websearch',
          'fetch_page',
          'extract_content',
        ])
      } finally {
        await harness.dispose()
      }
    })
  })
})
