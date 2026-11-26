import type { WebSearchClient, WebSearchInput, WebSearchOutput } from './types.js'

export interface TavilyClientOptions {
  readonly apiKey: string
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
}

export class TavilyClient implements WebSearchClient {
  constructor(private readonly options: TavilyClientOptions) {}

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    if (!this.options.apiKey) {
      throw new Error('TAVILY_API_KEY is required')
    }
    const fetchImpl = this.options.fetchImpl ?? fetch
    const response = await fetchImpl(this.options.baseUrl ?? 'https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.options.apiKey}`,
      },
      body: JSON.stringify({
        query: input.query,
        max_results: input.maxResults ?? 5,
      }),
    })
    if (!response.ok) {
      throw new Error(`Tavily request failed: HTTP ${response.status}`)
    }
    const data = (await response.json()) as TavilyResponse
    return {
      provider: 'tavily',
      query: input.query,
      results: data.results
        .slice(0, Math.max(1, Math.min(input.maxResults ?? 5, 10)))
        .map((item) => ({
          title: item.title,
          url: item.url,
          snippet: item.content ?? '',
        })),
    }
  }
}

interface TavilyResponse {
  results: Array<{
    title: string
    url: string
    content?: string
  }>
}
