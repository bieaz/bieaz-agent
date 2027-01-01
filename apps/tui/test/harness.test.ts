import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import { WebFetchClient } from '@crawler-agent/tools-webfetch/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createTuiHarness } from '../src/harness.js'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]
const temporaryDirectories: string[] = []

const searchClient: WebSearchClient = {
  async search(input) {
    return { provider: 'test', query: input.query, results: [] }
  },
}

function pageResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-tui-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('TUI harness', () => {
  it('registers search, page fetch, and crawl tools together', async () => {
    const fetchClient = new WebFetchClient({ resolveHostname: publicDns })
    const harness = await createTuiHarness({
      provider: createMockProvider(),
      searchClient,
      fetchClient,
    })

    try {
      expect(harness.registry.list().map((tool) => tool.name)).toEqual([
        'websearch',
        'fetch_page',
        'parse_links',
        'extract_content',
        'crawl_site',
      ])
    } finally {
      await harness.dispose()
    }
  })

  it('runs crawl_site through the TUI harness composition', async () => {
    const calls: string[] = []
    const fetchClient = new WebFetchClient({
      resolveHostname: publicDns,
      fetchImpl: async (input) => {
        const url = String(input)
        calls.push(url)
        return url === 'https://example.com/'
          ? pageResponse('<title>Root</title><a href="/child">Child</a>')
          : pageResponse('<title>Child</title><p>Child page</p>')
      },
    })
    const harness = await createTuiHarness({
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
      searchClient,
      fetchClient,
      crawlerPolicy: { minIntervalMs: 0 },
    })

    try {
      const result = await harness.run('inspect https://example.com/')

      expect(result.status).toBe('completed')
      expect(calls).toEqual(['https://example.com/', 'https://example.com/child'])
      expect(result.answer).toContain('"pagesAttempted": 2')
      expect(result.answer).toContain('"status": "completed"')
    } finally {
      await harness.dispose()
    }
  })

  it('persists runs under the configured directory', async () => {
    const runsDir = await createTemporaryDirectory()
    const harness = await createTuiHarness({
      provider: createMockProvider({
        toolCall: {
          id: 'persist-1',
          name: 'websearch',
          arguments: { query: 'persist this run' },
        },
        finalAnswer: () => 'persisted TUI answer',
      }),
      searchClient,
      runsDir,
    })

    try {
      expect(harness.runStore).toBeDefined()
      expect(harness.registry.list().map((tool) => tool.name)).toEqual([
        'websearch',
        'fetch_page',
        'parse_links',
        'extract_content',
        'crawl_site',
      ])

      const result = await harness.run('persist this TUI run')
      const runDirectory = join(runsDir, result.runId)

      await expect(access(join(runDirectory, 'session.jsonl'))).resolves.toBeUndefined()
      await expect(access(join(runDirectory, 'events.jsonl'))).resolves.toBeUndefined()
      await expect(access(join(runDirectory, 'result.json'))).resolves.toBeUndefined()
    } finally {
      await harness.dispose()
    }
  })

  it('injects the generic retrieval prompt into the first model request', async () => {
    const runsDir = await createTemporaryDirectory()
    const prompts: string[] = []
    const harness = await createTuiHarness({
      provider: {
        async request(request) {
          const systemMessage = request.messages.find((message) => message.role === 'system')
          if (systemMessage?.role === 'system') {
            prompts.push(systemMessage.content)
          }
          return { type: 'final', content: 'answer' }
        },
      },
      searchClient,
      runsDir,
    })

    try {
      await harness.run('find and verify a fact')
    } finally {
      await harness.dispose()
    }

    expect(prompts).toHaveLength(1)
    const prompt = prompts[0]?.toLowerCase() ?? ''
    expect(prompt).toContain('only evidence returned by tools')
    expect(prompt).toContain('summaries are leads')
    expect(prompt).toContain('original source')
    expect(prompt).toContain('first sentence')
    expect(prompt).toContain('do not invent')
    expect(prompt).toContain('language, format, units')
    expect(prompt).toContain('insufficient')
    expect(prompt).toContain('identical search query')
    expect(prompt).toContain('remaining budget')
  })
})
