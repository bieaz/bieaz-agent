import { requestSearchJson } from './request.js'
import type { WebSearchClient, WebSearchInput, WebSearchOutput } from './types.js'

export interface TavilyClientOptions {
  readonly apiKey: string
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
  readonly timeoutMs?: number
}

interface TavilyResponse {
  readonly results?: readonly {
    readonly title: string
    readonly url: string
    readonly content?: string
  }[]
}

const DEFAULT_TAVILY_BASE_URL = 'https://api.tavily.com/search'
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_RESULTS = 5

export class TavilyClient implements WebSearchClient {
  readonly #apiKey: string
  readonly #fetchImpl: typeof fetch | undefined
  readonly #baseUrl: string
  readonly #timeoutMs: number

  constructor(options: TavilyClientOptions) {
    this.#apiKey = options.apiKey.trim()
    this.#fetchImpl = options.fetchImpl
    this.#baseUrl = options.baseUrl ?? DEFAULT_TAVILY_BASE_URL
    this.#timeoutMs = normalizeTimeout(options.timeoutMs)
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    if (this.#apiKey.length === 0) {
      throw new Error('TAVILY_API_KEY is required')
    }
    const query = input.query
    if (query.trim().length === 0) {
      throw new Error('query must not be blank')
    }
    const maxResults = clampMaxResults(input.maxResults ?? DEFAULT_MAX_RESULTS)
    const body: Record<string, unknown> = {
      query,
      max_results: maxResults,
    }
    if (input.searchDepth !== undefined) body.search_depth = input.searchDepth
    if (input.topic !== undefined) body.topic = input.topic
    if (input.timeRange !== undefined) body.time_range = input.timeRange
    const timeoutMs = resolveInputTimeout(input.timeoutMs, this.#timeoutMs)

    try {
      const data = await requestSearchJson<TavilyResponse>({
        url: this.#baseUrl,
        init: {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.#apiKey}`,
          },
          body: JSON.stringify(body),
        },
        timeoutMs,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(this.#fetchImpl === undefined ? {} : { fetchImpl: this.#fetchImpl }),
      })
      return {
        provider: 'tavily',
        query,
        results: (data.results ?? []).slice(0, maxResults).map((item) => ({
          title: item.title,
          url: item.url,
          snippet: item.content ?? '',
        })),
      }
    } catch (error) {
      throw redactApiKey(error, this.#apiKey)
    }
  }
}

function clampMaxResults(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_MAX_RESULTS
  }
  return Math.max(1, Math.min(10, Math.round(value)))
}

function normalizeTimeout(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_TIMEOUT_MS
  }
  return Math.max(1, Math.floor(value))
}

function resolveInputTimeout(inputTimeoutMs: number | undefined, fallback: number): number {
  if (inputTimeoutMs === undefined || !Number.isFinite(inputTimeoutMs) || inputTimeoutMs <= 0) {
    return fallback
  }
  return Math.max(1, Math.floor(inputTimeoutMs))
}

function redactApiKey(error: unknown, apiKey: string): unknown {
  if (apiKey.length === 0 || !(error instanceof Error) || !error.message.includes(apiKey)) {
    return error
  }
  return new Error(error.message.replaceAll(apiKey, '[redacted]'))
}
