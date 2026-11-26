import type { WebSearchClient, WebSearchInput, WebSearchOutput } from './types.js'

export interface DuckDuckGoClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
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
    const response = await fetchImpl(url)
    if (!response.ok) {
      throw new Error(`DuckDuckGo request failed: HTTP ${response.status}`)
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
