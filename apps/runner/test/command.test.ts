import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import type { Provider } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import type { WebFetchClient } from '@crawler-agent/tools-webfetch/index.js'
import { executeRunnerCommand } from '../src/command.js'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

const searchClient: WebSearchClient = {
  async search(input) {
    return {
      provider: 'test',
      query: input.query,
      results: [],
    }
  },
}

async function makeTempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-runner-command-'))
  directories.push(directory)
  return directory
}

const baseArgs = [
  '--baseurl',
  'https://bench.example/model/v1',
  '--key',
  'temporary-secret',
  'prompt',
] as const

describe('Runner command', () => {
  it('executes one prompt and emits a result block with an absolute trace path', async () => {
    const traceDirectory = await makeTempDirectory()
    const outcome = await executeRunnerCommand(
      [...baseArgs, '  find the answer\nand explain it  '],
      {
        provider: createMockProvider({
          toolCall: {
            id: 'search-1',
            name: 'websearch',
            arguments: { query: 'find the answer' },
          },
          finalAnswer: () => 'final answer',
        }),
        searchClient,
        traceDirectory,
      },
    )

    expect(outcome.exitCode).toBe(0)
    expect(outcome.stdout.match(/<hb_result>/g)).toHaveLength(1)
    expect(outcome.stdout).not.toContain('temporary-secret')
    const body = outcome.stdout.slice(
      outcome.stdout.indexOf('<hb_result>') + '<hb_result>'.length,
      outcome.stdout.indexOf('</hb_result>'),
    )
    const result = JSON.parse(body) as { answer: string; outputs: unknown[]; trace: string }
    expect(result.answer).toBe('final answer')
    expect(result.outputs).toEqual([])
    expect(result.trace.startsWith(traceDirectory)).toBe(true)
    const trace = await readFile(result.trace, 'utf8')
    expect(trace).toContain('  find the answer\\nand explain it  ')
    expect(trace).toContain('"role":"tool"')
    expect(trace).not.toContain('temporary-secret')
  })

  it('writes an H1 RunStore trace with usage and tool diagnostics', async () => {
    const traceDirectory = await makeTempDirectory()
    const outcome = await executeRunnerCommand([...baseArgs, 'find usage'], {
      provider: createMockProvider({
        script: [
          {
            response: {
              type: 'tool-calls',
              toolCalls: [
                { id: 'search-1', name: 'websearch', arguments: { query: 'find usage' } },
              ],
              usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
            },
          },
          {
            response: {
              type: 'final',
              content: 'final answer',
              usage: { inputTokens: 20, outputTokens: 3, totalTokens: 23 },
            },
          },
        ],
      }),
      searchClient: {
        async search(input) {
          return {
            provider: 'test',
            query: input.query,
            results: [{ title: 'Result', url: 'https://example.com/result', snippet: 'snippet' }],
          }
        },
      },
      traceDirectory,
    })

    expect(outcome.exitCode).toBe(0)
    const body = outcome.stdout.slice(
      outcome.stdout.indexOf('<hb_result>') + '<hb_result>'.length,
      outcome.stdout.indexOf('</hb_result>'),
    )
    const result = JSON.parse(body) as { trace: string }
    const runId = basename(result.trace)
      .replace(/^trace-/u, '')
      .replace(/\.jsonl$/u, '')
    const h1Trace = JSON.parse(
      await readFile(join(traceDirectory, 'run-store', runId, 'trace.json'), 'utf8'),
    ) as {
      readonly runId: string
      readonly status: string
      readonly usage: unknown
      readonly providerAttempts: readonly unknown[]
      readonly toolCalls: readonly {
        readonly name: string
        readonly status: string
        readonly diagnostics?: unknown
      }[]
    }

    expect(h1Trace).toMatchObject({
      runId,
      status: 'completed',
      usage: {
        status: 'reported',
        usage: { inputTokens: 30, outputTokens: 5, totalTokens: 35 },
      },
    })
    expect(h1Trace.providerAttempts).toHaveLength(2)
    expect(h1Trace.toolCalls).toHaveLength(1)
    expect(h1Trace.toolCalls[0]).toMatchObject({
      name: 'websearch',
      status: 'completed',
      diagnostics: { recall: { stage: 'search', retainedCount: 1 } },
    })
  })

  it('returns a nonzero exit code for an agent failure while still emitting a trace', async () => {
    const traceDirectory = await makeTempDirectory()
    const provider: Provider = {
      request: async () => {
        throw new Error('temporary-secret provider failure')
      },
    }
    const outcome = await executeRunnerCommand([...baseArgs, 'question'], {
      provider,
      searchClient,
      traceDirectory,
    })

    expect(outcome.exitCode).toBe(1)
    const body = outcome.stdout.slice(
      outcome.stdout.indexOf('<hb_result>') + '<hb_result>'.length,
      outcome.stdout.indexOf('</hb_result>'),
    )
    const result = JSON.parse(body) as { answer: string; trace: string }
    expect(result.answer).toContain('Agent failed')
    const trace = await readFile(result.trace, 'utf8')
    expect(trace).not.toContain('temporary-secret')
    const runId = basename(result.trace)
      .replace(/^trace-/u, '')
      .replace(/\.jsonl$/u, '')
    const h1Trace = await readFile(join(traceDirectory, 'run-store', runId, 'trace.json'), 'utf8')
    expect(h1Trace).not.toContain('temporary-secret')
  })

  it('writes the high-recall budget and actual retrieval prompt into runner evidence', async () => {
    const traceDirectory = await makeTempDirectory()
    const prompts: string[] = []
    const provider: Provider = {
      async request(request) {
        const systemMessage = request.messages.find((message) => message.role === 'system')
        if (systemMessage?.role === 'system') {
          prompts.push(systemMessage.content)
        }
        return { type: 'final', content: 'profile answer' }
      },
    }
    const outcome = await executeRunnerCommand([...baseArgs, 'profile trace'], {
      provider,
      searchClient,
      traceDirectory,
      env: {
        CRAWLER_AGENT_BUDGET_PROFILE: 'high-recall',
        CRAWLER_AGENT_MAX_STEPS: '5',
        CRAWLER_AGENT_TOOL_TIMEOUT_MS: '12000',
      },
    })

    expect(outcome.exitCode).toBe(0)
    const body = outcome.stdout.slice(
      outcome.stdout.indexOf('<hb_result>') + '<hb_result>'.length,
      outcome.stdout.indexOf('</hb_result>'),
    )
    const result = JSON.parse(body) as { trace: string }
    const traceRecords = (await readFile(result.trace, 'utf8'))
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as { role?: string; content?: string })
    expect(traceRecords[0]).toMatchObject({ role: 'system' })
    expect(traceRecords[0]?.content?.toLowerCase()).toContain('only evidence returned by tools')
    expect(traceRecords[0]?.content?.toLowerCase()).toContain('do not expose credentials')
    expect(prompts).toHaveLength(1)
    expect(prompts[0]?.toLowerCase()).toContain('original source')

    const runId = basename(result.trace)
      .replace(/^trace-/u, '')
      .replace(/\.jsonl$/u, '')
    const h1Trace = JSON.parse(
      await readFile(join(traceDirectory, 'run-store', runId, 'trace.json'), 'utf8'),
    ) as {
      readonly budget?: {
        readonly profile?: string
        readonly limits?: { readonly maxSearches?: number }
        readonly toolProfile?: { readonly maxSearchTimeoutMs?: number }
      }
    }
    expect(h1Trace.budget).toMatchObject({
      profile: 'high-recall',
      limits: { maxSearches: 16 },
      toolProfile: { maxSearchTimeoutMs: 20_000 },
    })
  })

  it('fails clearly on an invalid budget environment before calling the provider', async () => {
    const traceDirectory = await makeTempDirectory()
    let providerCalled = false
    const provider: Provider = {
      async request() {
        providerCalled = true
        return { type: 'final', content: 'unexpected' }
      },
    }

    const outcome = await executeRunnerCommand([...baseArgs, 'invalid env'], {
      provider,
      searchClient,
      traceDirectory,
      env: { CRAWLER_AGENT_BUDGET_PROFILE: 'turbo' },
    })

    expect(outcome.exitCode).toBe(2)
    expect(outcome.stderr).toContain('CRAWLER_AGENT_BUDGET_PROFILE')
    expect(providerCalled).toBe(false)
  })

  it('wires the run store into fetch_page artifact retention', async () => {
    const traceDirectory = await makeTempDirectory()
    const fetchClient = {
      async fetchPage(input: { readonly url: string }) {
        return {
          finalUrl: input.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<html><body><main><p>raw page</p></main></body></html>',
          redirects: [],
        }
      },
    } as unknown as WebFetchClient
    const outcome = await executeRunnerCommand([...baseArgs, 'retain raw html'], {
      provider: createMockProvider({
        script: [
          {
            response: {
              type: 'tool-calls',
              toolCalls: [
                {
                  id: 'fetch-1',
                  name: 'fetch_page',
                  arguments: { url: 'https://example.com/raw', retainRawHtml: true },
                },
              ],
            },
          },
          { response: { type: 'final', content: 'raw fetched' } },
        ],
      }),
      searchClient,
      fetchClient,
      traceDirectory,
    })

    expect(outcome.exitCode).toBe(0)
    const body = outcome.stdout.slice(
      outcome.stdout.indexOf('<hb_result>') + '<hb_result>'.length,
      outcome.stdout.indexOf('</hb_result>'),
    )
    const result = JSON.parse(body) as { trace: string }
    const trace = await readFile(result.trace, 'utf8')
    expect(trace).toContain('.artifacts/')
    expect(trace).not.toContain('retainRawHtml requires a configured artifact store')
  })
})
