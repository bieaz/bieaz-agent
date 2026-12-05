export interface WebFetchDependencies {
  readonly fetchImpl?: typeof fetch
  readonly resolveHostname?: (
    hostname: string,
  ) => Promise<readonly { address: string; family: number }[]>
}

export interface WebFetchClientOptions extends WebFetchDependencies {
  readonly userAgent?: string
  readonly timeoutMs?: number
  readonly maxRedirects?: number
  readonly maxBytes?: number
  readonly allowedContentTypes?: readonly string[]
}

export interface FetchedPage {
  readonly finalUrl: string
  readonly status: number
  readonly contentType?: string
  readonly contentLength?: number
  readonly body: string
  readonly title?: string
  readonly description?: string
  readonly ogTitle?: string
  readonly ogImage?: string
  readonly redirects: readonly string[]
}

export interface FetchedLink {
  readonly text: string
  readonly href: string
}
