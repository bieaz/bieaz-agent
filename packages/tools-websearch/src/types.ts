export interface WebSearchInput {
  readonly query: string
  readonly maxResults?: number
}

export interface WebSearchResultItem {
  readonly title: string
  readonly url: string
  readonly snippet?: string
  readonly provider?: string
  readonly score?: number
  readonly rank?: number
}

export interface WebSearchOutput {
  readonly provider: string
  readonly query: string
  readonly results: WebSearchResultItem[]
  readonly failures?: readonly string[]
}

export interface WebSearchClient {
  search(input: WebSearchInput): Promise<WebSearchOutput>
}
