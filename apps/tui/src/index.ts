import { createInterface } from 'node:readline/promises'
import { DeepSeekProvider, createMockProvider } from '@crawler-agent/llm/index.js'
import { createTuiHarness } from './harness.js'
import { createTuiSearchClient } from './search-client.js'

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

async function main(): Promise<void> {
  const provider = await createProvider()
  const harness = await createTuiHarness({
    provider,
    searchClient: createTuiSearchClient(),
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
