import {
  BochaClient,
  DuckDuckGoClient,
  MultiWebSearchClient,
  TavilyClient,
} from '@crawler-agent/tools-websearch/index.js'
import type { WebSearchBackend, WebSearchClient } from '@crawler-agent/tools-websearch/index.js'

export interface EnvSearchClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  readonly bochaBaseUrl?: string
  readonly tavilyBaseUrl?: string
  readonly duckDuckGoBaseUrl?: string
}

export function createEnvSearchClient(
  env: NodeJS.ProcessEnv = process.env,
  options: EnvSearchClientOptions = {},
): WebSearchClient {
  const bochaKey = env.BOCHA_API_KEY?.trim()
  const tavilyKey = env.TAVILY_API_KEY?.trim()
  const fetchOptions = options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }
  const timeoutOption = options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }
  const backends: WebSearchBackend[] = []

  if (bochaKey) {
    backends.push({
      name: 'bocha',
      client: new BochaClient({
        apiKey: bochaKey,
        ...fetchOptions,
        ...timeoutOption,
        ...(options.bochaBaseUrl === undefined ? {} : { baseUrl: options.bochaBaseUrl }),
      }),
      ...timeoutOption,
    })
  }
  if (tavilyKey) {
    backends.push({
      name: 'tavily',
      client: new TavilyClient({
        apiKey: tavilyKey,
        ...fetchOptions,
        ...timeoutOption,
        ...(options.tavilyBaseUrl === undefined ? {} : { baseUrl: options.tavilyBaseUrl }),
      }),
      ...timeoutOption,
    })
  }

  if (backends.length === 0) {
    return new DuckDuckGoClient({
      ...fetchOptions,
      ...timeoutOption,
      ...(options.duckDuckGoBaseUrl === undefined ? {} : { baseUrl: options.duckDuckGoBaseUrl }),
    })
  }
  if (backends.length === 1) {
    return backends[0]?.client ?? new DuckDuckGoClient()
  }
  return new MultiWebSearchClient({
    backends,
    mode: 'fallback',
    strategy: 'order',
    failurePolicy: 'degrade',
  })
}
