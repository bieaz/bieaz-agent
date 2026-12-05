import type {
  WebSearchClient,
  WebSearchInput,
  WebSearchOutput,
  WebSearchResultItem,
} from './types.js'

export interface WebSearchBackend {
  readonly name: string
  readonly client: WebSearchClient
  readonly timeoutMs?: number
  readonly weight?: number
}

export type WebSearchFusionStrategy = 'order' | 'interleave' | 'weighted' | 'rrf'
export type WebSearchFailurePolicy = 'ignore' | 'degrade' | 'partial' | 'fail'

export interface MultiWebSearchClientOptions {
  readonly backends: readonly WebSearchBackend[]
  readonly strategy?: WebSearchFusionStrategy
  readonly failurePolicy?: WebSearchFailurePolicy
  readonly maxResults?: number
  readonly canonicalizeUrl?: (url: string) => string
}

interface BackendResult {
  readonly name: string
  readonly results: readonly WebSearchResultItem[]
}

interface BackendOutcome {
  readonly name: string
  readonly result?: BackendResult
  readonly error?: string
}

export class MultiWebSearchClient implements WebSearchClient {
  private readonly backends: readonly WebSearchBackend[]
  private readonly strategy: WebSearchFusionStrategy
  private readonly failurePolicy: WebSearchFailurePolicy
  private readonly maxResults: number | undefined
  private readonly canonicalizeUrl: (url: string) => string

  constructor(options: MultiWebSearchClientOptions) {
    if (options.backends.length === 0) {
      throw new Error('MultiWebSearchClient requires at least one backend')
    }
    this.backends = options.backends
    this.strategy = options.strategy ?? 'interleave'
    this.failurePolicy = options.failurePolicy ?? 'partial'
    this.maxResults = options.maxResults
    this.canonicalizeUrl = options.canonicalizeUrl ?? defaultCanonicalizeUrl
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    const query = input.query.trim()
    if (!query) {
      throw new Error('query must not be blank')
    }
    const maxResults = clampMaxResults(this.maxResults ?? input.maxResults ?? 5)
    const outcomes = await Promise.all(
      this.backends.map((backend) => this.runBackend(backend, { query, maxResults })),
    )

    const successes = outcomes
      .filter((outcome): outcome is BackendOutcome & { result: BackendResult } =>
        Boolean(outcome.result),
      )
      .map((outcome) => outcome.result)
    const failures = outcomes
      .filter((outcome) => outcome.error !== undefined)
      .map((outcome) => `${outcome.name}: ${outcome.error}`)

    if (failures.length > 0 && this.failurePolicy === 'fail') {
      throw new Error(failures[0])
    }
    if (successes.length === 0) {
      if (this.failurePolicy === 'ignore') {
        return { provider: 'multi', query, results: [] }
      }
      throw new Error(`all websearch backends failed: ${failures.join('; ')}`)
    }

    const results = this.fuse(successes, maxResults)
    const output: WebSearchOutput = {
      provider: 'multi',
      query,
      results,
      ...(this.failurePolicy === 'degrade' && failures.length > 0 ? { failures } : {}),
    }
    return output
  }

  private async runBackend(
    backend: WebSearchBackend,
    input: WebSearchInput,
  ): Promise<BackendOutcome> {
    try {
      const output = await withTimeout(
        backend.client.search(input),
        backend.timeoutMs ?? 5000,
        `${backend.name} timed out`,
      )
      return {
        name: backend.name,
        result: {
          name: backend.name,
          results: output.results.map((item) => ({
            ...item,
            provider: item.provider ?? backend.name,
          })),
        },
      }
    } catch (error) {
      return {
        name: backend.name,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private fuse(successes: readonly BackendResult[], maxResults: number): WebSearchResultItem[] {
    switch (this.strategy) {
      case 'order':
        return fuseOrder(successes, maxResults, this.canonicalizeUrl)
      case 'interleave':
        return fuseInterleave(successes, maxResults, this.canonicalizeUrl)
      case 'weighted':
        return fuseWeighted(successes, this.backends, maxResults, this.canonicalizeUrl)
      case 'rrf':
        return fuseRrf(successes, maxResults, this.canonicalizeUrl)
    }
  }
}

function fuseOrder(
  successes: readonly BackendResult[],
  maxResults: number,
  canonicalizeUrl: (url: string) => string,
): WebSearchResultItem[] {
  const output: WebSearchResultItem[] = []
  const seen = new Set<string>()
  for (const backend of successes) {
    for (const item of backend.results) {
      const key = canonicalizeUrl(item.url)
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      output.push({ ...item, provider: item.provider ?? backend.name })
      if (output.length >= maxResults) {
        return output
      }
    }
  }
  return output
}

function fuseInterleave(
  successes: readonly BackendResult[],
  maxResults: number,
  canonicalizeUrl: (url: string) => string,
): WebSearchResultItem[] {
  const output: WebSearchResultItem[] = []
  const seen = new Set<string>()
  const queues = successes.map((backend) => [...backend.results])
  let added = true
  while (output.length < maxResults && added) {
    added = false
    for (const [index, queue] of queues.entries()) {
      while (queue.length > 0) {
        const item = queue.shift()
        if (!item) break
        const key = canonicalizeUrl(item.url)
        if (seen.has(key)) continue
        seen.add(key)
        output.push({ ...item, provider: item.provider ?? successes[index]?.name ?? '' })
        added = true
        break
      }
    }
  }
  return output
}

function fuseWeighted(
  successes: readonly BackendResult[],
  backends: readonly WebSearchBackend[],
  maxResults: number,
  canonicalizeUrl: (url: string) => string,
): WebSearchResultItem[] {
  const resultByName = new Map(successes.map((backend) => [backend.name, backend]))
  const queues = new Map(successes.map((backend) => [backend.name, [...backend.results]]))
  const weights = backends.map((backend) => Math.max(1, Math.round(backend.weight ?? 1)))
  const schedule: string[] = []
  while (schedule.length < maxResults) {
    let progressed = false
    for (let index = 0; index < backends.length; index++) {
      const backend = backends[index]
      if (!backend) continue
      for (let count = 0; count < (weights[index] ?? 1); count++) {
        if (schedule.length < maxResults) {
          schedule.push(backend.name)
          progressed = true
        }
      }
    }
    if (!progressed) break
  }

  const output: WebSearchResultItem[] = []
  const seen = new Set<string>()
  for (const name of schedule) {
    const queue = queues.get(name)
    if (!queue) continue
    while (queue.length > 0) {
      const item = queue.shift()
      if (!item) break
      const key = canonicalizeUrl(item.url)
      if (seen.has(key)) continue
      seen.add(key)
      output.push({ ...item, provider: item.provider ?? resultByName.get(name)?.name ?? name })
      break
    }
    if (output.length >= maxResults) break
  }
  return output
}

function fuseRrf(
  successes: readonly BackendResult[],
  maxResults: number,
  canonicalizeUrl: (url: string) => string,
): WebSearchResultItem[] {
  const merged = new Map<string, WebSearchResultItem & { score: number }>()
  const firstSeen = new Map<string, number>()
  let order = 0

  for (const backend of successes) {
    backend.results.forEach((item, index) => {
      const key = canonicalizeUrl(item.url)
      const score = 1 / (60 + index + 1)
      const current = merged.get(key)
      if (current) {
        current.score += score
        return
      }
      merged.set(key, { ...item, provider: item.provider ?? backend.name, score })
      firstSeen.set(key, order++)
    })
  }

  const ranked = [...merged.values()]
    .map((item, index) => ({ item, firstSeen: firstSeen.get(canonicalizeUrl(item.url)) ?? index }))
    .sort((left, right) => right.item.score - left.item.score || left.firstSeen - right.firstSeen)
    .slice(0, maxResults)
    .map(({ item }, index) => ({ ...item, rank: index + 1 }))

  return ranked
}

function defaultCanonicalizeUrl(url: string): string {
  const trimmed = url.trim()
  try {
    const parsed = new URL(trimmed)
    parsed.hash = ''
    parsed.hostname = parsed.hostname.toLowerCase()
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.startsWith('utm_')) {
        parsed.searchParams.delete(key)
      }
    }
    return parsed.toString()
  } catch {
    return trimmed
  }
}

function clampMaxResults(value: number): number {
  return Math.max(1, Math.min(10, Math.round(value)))
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
