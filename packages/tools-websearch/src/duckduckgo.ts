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

export class DuckDuckGoClient implements WebSearchClient {
  constructor(private readonly options: DuckDuckGoClientOptions = {}) {}

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    const query = input.query.trim()
    if (!query) {
      throw new Error('query must not be blank')
    }
    const url = new URL(this.options.baseUrl ?? 'https://api.duckduckgo.com/')
    url.searchParams.set('q', query)
    url.searchParams.set('format', 'json')
    url.searchParams.set('no_html', '1')
    const fetchImpl = this.options.fetchImpl ?? fetch
    const timeoutMs = resolveTimeout(input.timeoutMs, this.options.timeoutMs)
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    let response: Response
    try {
      response = await fetchImpl(url, { signal: controller.signal })
      if (!response.ok) {
        throw new Error(`DuckDuckGo request failed: HTTP ${response.status}`)
      }
    } catch (error) {
      if (timedOut) {
        throw new Error(`DuckDuckGo request timed out after ${timeoutMs}ms`, { cause: error })
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
    const data = (await response.json()) as DuckDuckGoResponse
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
      results: results.slice(0, Math.max(1, Math.min(input.maxResults ?? 5, 10))),
    }
  }
}

function resolveTimeout(
  inputTimeoutMs: number | undefined,
  optionTimeoutMs: number | undefined,
): number {
  const option =
    optionTimeoutMs !== undefined && Number.isFinite(optionTimeoutMs) && optionTimeoutMs > 0
      ? Math.max(1, Math.floor(optionTimeoutMs))
      : 5_000
  if (inputTimeoutMs === undefined || !Number.isFinite(inputTimeoutMs) || inputTimeoutMs <= 0) {
    return option
  }
  return Math.min(option, Math.max(1, Math.floor(inputTimeoutMs)))
}
