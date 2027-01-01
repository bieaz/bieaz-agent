import { requestSearchJson } from './request.js'
import type { WebSearchClient, WebSearchInput, WebSearchOutput } from './types.js'

export interface BochaClientOptions {
  readonly apiKey: string
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: typeof fetch
}

interface BochaWebPage {
  readonly name?: string
  readonly url?: string
  readonly snippet?: string
  readonly summary?: string
}

interface BochaResponse {
  readonly data?: {
    readonly webPages?: {
      readonly value?: readonly BochaWebPage[]
    }
  }
}

const DEFAULT_BOCHA_BASE_URL = 'https://api.bochaai.com/v1/web-search'
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_RESULTS = 5

export class BochaClient implements WebSearchClient {
  readonly #apiKey: string
  readonly #baseUrl: string
  readonly #timeoutMs: number
  readonly #fetchImpl: typeof fetch | undefined

  constructor(options: BochaClientOptions) {
    this.#apiKey = options.apiKey.trim()
    this.#baseUrl = options.baseUrl ?? DEFAULT_BOCHA_BASE_URL
    this.#timeoutMs = normalizeTimeout(options.timeoutMs)
    this.#fetchImpl = options.fetchImpl
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    if (this.#apiKey.length === 0) {
      throw new Error('BOCHA_API_KEY is required')
    }
    const query = input.query
    if (query.trim().length === 0) {
      throw new Error('query must not be blank')
    }
    const maxResults = clampMaxResults(input.maxResults ?? DEFAULT_MAX_RESULTS)
    const timeoutMs = resolveInputTimeout(input.timeoutMs, this.#timeoutMs)
    const body = {
      query,
      summary: true,
      count: maxResults,
      page: 1,
    }

    try {
      const data = await requestSearchJson<BochaResponse>({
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
      const value = data.data?.webPages?.value ?? []
      return {
        provider: 'bocha',
        query,
        results: value.slice(0, maxResults).map((item) => ({
          title: item.name ?? item.url ?? '',
          url: item.url ?? '',
          snippet: nonEmpty(item.summary) ?? item.snippet ?? '',
        })),
      }
    } catch (error) {
      throw redactApiKey(error, this.#apiKey)
    }
  }
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed.length === 0 ? undefined : value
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
