import { requestSearchJson } from './request.js'
import type { WebSearchClient, WebSearchInput, WebSearchOutput } from './types.js'

export interface DuckDuckGoClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
  readonly timeoutMs?: number
}

interface DuckDuckGoTopic {
  FirstURL?: string
  Text?: string
  Topics?: DuckDuckGoTopic[]
}

interface DuckDuckGoResponse {
  Heading?: string
  AbstractURL?: string
  AbstractText?: string
  RelatedTopics?: DuckDuckGoTopic[]
}

const DEFAULT_DUCKDUCKGO_BASE_URL = 'https://api.duckduckgo.com/'
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_RESULTS = 5

export class DuckDuckGoClient implements WebSearchClient {
  readonly #fetchImpl: typeof fetch | undefined
  readonly #baseUrl: string
  readonly #timeoutMs: number

  constructor(options: DuckDuckGoClientOptions = {}) {
    this.#fetchImpl = options.fetchImpl
    this.#baseUrl = options.baseUrl ?? DEFAULT_DUCKDUCKGO_BASE_URL
    this.#timeoutMs = normalizeTimeout(options.timeoutMs)
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    const query = input.query
    if (query.trim().length === 0) {
      throw new Error('query must not be blank')
    }
    const url = new URL(this.#baseUrl)
    url.searchParams.set('q', query)
    url.searchParams.set('format', 'json')
    url.searchParams.set('no_html', '1')
    const maxResults = clampMaxResults(input.maxResults ?? DEFAULT_MAX_RESULTS)
    const timeoutMs = resolveInputTimeout(input.timeoutMs, this.#timeoutMs)
    const data = await requestSearchJson<DuckDuckGoResponse>({
      url,
      init: {
        method: 'GET',
        headers: { accept: 'application/json' },
      },
      timeoutMs,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(this.#fetchImpl === undefined ? {} : { fetchImpl: this.#fetchImpl }),
    })
    const results: WebSearchOutput['results'] = []
    const pushTopic = (topic: DuckDuckGoTopic): void => {
      if (topic.FirstURL && topic.Text) {
        results.push({
          title: topic.Text.split(' - ')[0] ?? topic.Text,
          url: topic.FirstURL,
          snippet: topic.Text,
        })
      }
      for (const child of topic.Topics ?? []) {
        pushTopic(child)
      }
    }
    if (data.AbstractURL && data.AbstractText) {
      results.push({
        title: data.Heading ?? query,
        url: data.AbstractURL,
        snippet: data.AbstractText,
      })
    }
    for (const topic of data.RelatedTopics ?? []) {
      pushTopic(topic)
    }
    return {
      provider: 'duckduckgo',
      query,
      results: results.slice(0, maxResults),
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
