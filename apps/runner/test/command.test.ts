import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import type { Provider } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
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
  })
})
