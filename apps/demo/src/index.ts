import { DuckDuckGoClient, webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import { createMiniHarness } from '@crawler-agent/tui-core/index.js'
import { createMockProvider } from '@crawler-agent/llm/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'

export function createReproducibleSearchResponse(): Response {
  return new Response(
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
}

export function createDemoSearchClient(fetchImpl: typeof fetch): WebSearchClient {
  return new DuckDuckGoClient({ fetchImpl })
}

export function createOfflineDemoSearchClient(): WebSearchClient {
  return new DuckDuckGoClient({
    fetchImpl: () => Promise.resolve(createReproducibleSearchResponse()),
  })
}

export async function runDemo(searchClient: WebSearchClient) {
  const provider = createMockProvider({
    toolCall: {
      id: 'demo-websearch-call',
      name: 'websearch',
      arguments: { query: 'Node.js web crawler' },
    },
    finalAnswer: ({ toolResults }: { toolResults: string[] }) =>
      `Tool result: ${toolResults[0] ?? 'none'}`,
  })
  const harness = await createMiniHarness({
    provider,
    plugins: [webSearchPreset({ client: searchClient })],
  })
  const result = await harness.run('Search for Node.js crawler tutorials')
  console.log(result.answer)
  console.log(`status: ${result.status}`)
  return result
}

const searchClient =
  process.env.CRAWLER_DEMO_LIVE === '1' ? new DuckDuckGoClient() : createOfflineDemoSearchClient()

void runDemo(searchClient).catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
