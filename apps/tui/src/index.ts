import { createInterface } from 'node:readline/promises'
import {
  DuckDuckGoClient,
  MultiWebSearchClient,
  TavilyClient,
} from '@crawler-agent/tools-websearch/index.js'
import { DeepSeekProvider, createMockProvider } from '@crawler-agent/llm/index.js'
import type { WebSearchBackend, WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createTuiHarness } from './harness.js'

async function createProvider() {
  const apiKey = process.env.DEEPSEEK_API_KEY
  if (apiKey) {
    return new DeepSeekProvider({
      apiKey,
      baseUrl: process.env.DEEPSEEK_BASE_URL || undefined,
      model: process.env.DEEPSEEK_MODEL || undefined,
    })
  }
  return createMockProvider({
    toolCall: {
      id: 'demo-websearch-call',
      name: 'websearch',
      arguments: { query: 'DeepSeek Harness preset plugin architecture' },
    },
    finalAnswer: ({ toolResults }) =>
      `Websearch completed. Result: ${toolResults[0] ?? 'no result'}`,
  })
}

function createSearchClient(): WebSearchClient {
  const tavilyKey = process.env.TAVILY_API_KEY
  const backends: WebSearchBackend[] = []
  if (tavilyKey) {
    backends.push({ name: 'tavily', client: new TavilyClient({ apiKey: tavilyKey }) })
  }
  backends.push({ name: 'duckduckgo', client: new DuckDuckGoClient() })

  if (backends.length === 1) {
    return backends[0]?.client ?? new DuckDuckGoClient()
  }
  return new MultiWebSearchClient({
    backends,
    strategy: 'interleave',
    failurePolicy: 'partial',
  })
}

async function main(): Promise<void> {
  const provider = await createProvider()
  const harness = await createTuiHarness({
    provider,
    searchClient: createSearchClient(),
  })
  harness.events.on('tool.called', (event) => {
    console.log(`tool called: ${(event as { name?: string }).name ?? 'unknown'}`)
  })
  harness.events.on('tool.completed', (event) => {
    console.log(`tool completed: ${(event as { name?: string }).name ?? 'unknown'}`)
  })
  harness.events.on('agent.completed', (event) => {
    console.log(`agent completed in ${(event as { steps?: number }).steps ?? '?'} step(s)`)
  })
  console.log('Crawler Agent TUI')
  console.log(
    `Tools: ${harness.registry
      .list()
      .map((tool) => tool.name)
      .join(', ')}`,
  )
  console.log('Type a task, or :quit to exit.')
  const readline = createInterface({ input: process.stdin, output: process.stdout })
  while (true) {
    const input = (await readline.question('> ')).trim()
    if (!input) continue
    if (input === ':quit' || input === ':exit') break
    const result = await harness.run(input)
    console.log(result.answer)
    console.log(`status: ${result.status}`)
    console.log(`run: ${result.runId}`)
  }
  readline.close()
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
