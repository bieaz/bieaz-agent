import { randomUUID } from 'node:crypto'
import { canonicalizeToolUrl, createRecallObservation } from '@crawler-agent/core/index.js'
import type { RecallObservation } from '@crawler-agent/core/index.js'
import { rankSearchSources } from './source-ranking.js'
import type {
  WebSearchBackendDiagnostic,
  WebSearchBackendHealthOptions,
  WebSearchClient,
  WebSearchDiagnostics,
  WebSearchFallbackReason,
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
export type MultiWebSearchMode = 'fanout' | 'fallback'

export interface MultiWebSearchClientOptions {
  readonly backends: readonly WebSearchBackend[]
  readonly mode?: MultiWebSearchMode
  readonly strategy?: WebSearchFusionStrategy
  readonly failurePolicy?: WebSearchFailurePolicy
  readonly maxResults?: number
  readonly canonicalizeUrl?: (url: string) => string
  readonly backendHealth?: WebSearchBackendHealthOptions
  readonly preferredDomains?: readonly string[]
  readonly freshnessWeight?: number
  readonly freshnessReferenceTimeMs?: number
}

interface IndexedBackend {
  readonly backend: WebSearchBackend
  readonly index: number
}

interface BackendHealthState {
  readonly degraded: boolean
}

interface BackendResult {
  readonly name: string
  readonly results: readonly WebSearchResultItem[]
}

interface BackendOutcome {
  readonly diagnostic: WebSearchBackendDiagnostic
  readonly result?: BackendResult
  readonly error?: string
}

export class MultiWebSearchClient implements WebSearchClient {
  private readonly backends: readonly WebSearchBackend[]
  private readonly mode: MultiWebSearchMode
  private readonly strategy: WebSearchFusionStrategy
  private readonly failurePolicy: WebSearchFailurePolicy
  private readonly maxResults: number | undefined
  private readonly canonicalizeUrl: (url: string) => string
  private readonly healthOptions: WebSearchBackendHealthOptions | undefined
  private readonly preferredDomains: readonly string[] | undefined
  private readonly freshnessWeight: number | undefined
  private readonly freshnessReferenceTimeMs: number | undefined
  private readonly healthStates = new Map<number, BackendHealthState>()

  constructor(options: MultiWebSearchClientOptions) {
    if (options.backends.length === 0) {
      throw new Error('MultiWebSearchClient requires at least one backend')
    }
    this.backends = options.backends
    this.mode = options.mode ?? 'fanout'
    this.strategy = options.strategy ?? 'interleave'
    this.failurePolicy = options.failurePolicy ?? 'partial'
    this.maxResults = options.maxResults
    this.canonicalizeUrl = options.canonicalizeUrl ?? canonicalizeToolUrl
    this.healthOptions = options.backendHealth
    this.preferredDomains = options.preferredDomains
    this.freshnessWeight = options.freshnessWeight
    this.freshnessReferenceTimeMs = options.freshnessReferenceTimeMs
  }

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    const query = input.query.trim()
    if (!query) {
      throw new Error('query must not be blank')
    }
    const maxResults = clampMaxResults(this.maxResults ?? input.maxResults ?? 5)
    const normalizedInput = { ...input, query, maxResults }
    if (this.mode === 'fallback') {
      return this.searchFallback(normalizedInput, maxResults)
    }
    const outcomes = await this.runBackends(normalizedInput, maxResults)

    const successes = outcomes
      .filter((outcome): outcome is BackendOutcome & { result: BackendResult } =>
        Boolean(outcome.result),
      )
      .map((outcome) => outcome.result)
    const failures = outcomes
      .filter((outcome) => outcome.error !== undefined)
      .map((outcome) => `${outcome.diagnostic.name}: ${outcome.error}`)

    if (failures.length > 0 && this.failurePolicy === 'fail') {
      throw new Error(failures[0])
    }
    const fused = successes.length === 0 ? [] : this.fuse(successes, maxResults)
    const results = this.rankResults(fused, maxResults)
    const diagnostics = createDiagnostics(
      outcomes.map((outcome) => outcome.diagnostic),
      successes,
      results,
      failures.length,
      this.canonicalizeUrl,
    )

    if (successes.length === 0) {
      if (this.failurePolicy === 'ignore') {
        return { provider: 'multi', query, results: [], diagnostics }
      }
      throw new Error(`all websearch backends failed: ${failures.join('; ')}`)
    }

    const output: WebSearchOutput = {
      provider: 'multi',
      query,
      results,
      diagnostics,
      ...(this.failurePolicy === 'degrade' && failures.length > 0 ? { failures } : {}),
    }
    return output
  }

  private async searchFallback(
    input: WebSearchInput,
    maxResults: number,
  ): Promise<WebSearchOutput> {
    const outcomes = new Array<BackendOutcome | undefined>(this.backends.length)
    const slowThresholdMs = normalizeSlowThreshold(this.healthOptions?.slowThresholdMs)

    for (let index = 0; index < this.backends.length; index++) {
      const backend = this.backends[index]
      if (backend === undefined) continue
      const outcome = withHealth(await this.runBackend(backend, input), slowThresholdMs)
      outcomes[index] = outcome
      this.healthStates.set(index, { degraded: outcome.diagnostic.health === 'degraded' })
      if ((outcome.result?.results.length ?? 0) > 0) {
        break
      }
    }

    const complete = this.backends.map((backend, index) => {
      return outcomes[index] ?? fallbackSkippedOutcome(backend.name)
    })
    const winner = complete.find((outcome) => (outcome.result?.results.length ?? 0) > 0)?.result
    const failures = collectFallbackFailures(complete)
    const results =
      winner === undefined
        ? []
        : this.rankResults(fuseOrder([winner], maxResults, this.canonicalizeUrl), maxResults)
    const errorCount = complete.filter((outcome) => outcome.error !== undefined).length
    const emptyResults =
      winner !== undefined || errorCount > 0
        ? []
        : complete
            .filter((outcome) => outcome.diagnostic.status === 'empty')
            .map((outcome) => ({ name: outcome.diagnostic.name, results: [] }))
    const successesForDiagnostics = winner === undefined ? emptyResults : [winner]
    const diagnostics = createDiagnostics(
      complete.map((outcome) => outcome.diagnostic),
      successesForDiagnostics,
      results,
      winner === undefined ? errorCount : failures.length,
      this.canonicalizeUrl,
    )

    if (this.failurePolicy === 'fail' && failures.length > 0) {
      throw new Error(failures.join('; '))
    }

    return {
      provider: 'multi',
      query: input.query,
      results,
      diagnostics,
      ...(failures.length === 0 ? {} : { failures }),
    }
  }

  private async runBackends(input: WebSearchInput, maxResults: number): Promise<BackendOutcome[]> {
    const items: IndexedBackend[] = this.backends.map((backend, index) => ({ backend, index }))
    const healthy: IndexedBackend[] = []
    const degraded: IndexedBackend[] = []
    for (const item of items) {
      if (this.healthStates.get(item.index)?.degraded === true) {
        degraded.push(item)
      } else {
        healthy.push(item)
      }
    }

    const outcomes = new Array<BackendOutcome | undefined>(this.backends.length)
    const maxFanout = normalizeFanout(this.healthOptions?.maxFanout, this.backends.length)
    const slowThresholdMs = normalizeSlowThreshold(this.healthOptions?.slowThresholdMs)

    const runWave = async (waveItems: readonly IndexedBackend[]): Promise<void> => {
      for (let start = 0; start < waveItems.length; start += maxFanout) {
        const wave = waveItems.slice(start, start + maxFanout)
        const results = await Promise.all(wave.map((item) => this.runBackend(item.backend, input)))
        for (let index = 0; index < wave.length; index++) {
          const item = wave[index]
          const outcome = results[index]
          if (item === undefined || outcome === undefined) {
            continue
          }
          const health =
            outcome.diagnostic.status === 'timeout' || outcome.diagnostic.status === 'failed'
              ? 'degraded'
              : outcome.diagnostic.durationMs >= slowThresholdMs
                ? 'degraded'
                : 'healthy'
          outcomes[item.index] = {
            ...outcome,
            diagnostic: {
              ...outcome.diagnostic,
              health,
            },
          }
          this.healthStates.set(item.index, { degraded: health === 'degraded' })
        }
      }
    }

    if (degraded.length === 0) {
      await runWave(healthy)
    } else if (healthy.length === 0) {
      await runWave(degraded)
    } else {
      await runWave(healthy)
      const healthySuccesses = healthy
        .map((item) => outcomes[item.index]?.result)
        .filter((result): result is BackendResult => result !== undefined)
      if (countUniqueCandidates(healthySuccesses, maxResults, this.canonicalizeUrl) < maxResults) {
        await runWave(degraded)
      }
    }

    return items.map((item) => {
      const outcome = outcomes[item.index]
      return outcome ?? skippedOutcome(item.backend.name)
    })
  }

  private async runBackend(
    backend: WebSearchBackend,
    input: WebSearchInput,
  ): Promise<BackendOutcome> {
    const backendAttemptId = randomUUID()
    const startedAt = performance.now()
    const timeoutMs = resolveBackendTimeout(input.timeoutMs, backend.timeoutMs)
    const backendController = new AbortController()
    const externalSignal = input.signal
    const onExternalAbort = () => backendController.abort(externalSignal?.reason)
    if (externalSignal?.aborted) {
      onExternalAbort()
    } else {
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
    }
    try {
      const output = await withTimeout(
        backend.client.search({
          ...input,
          timeoutMs,
          signal: backendController.signal,
        }),
        timeoutMs,
        `${backend.name} timed out`,
        () => backendController.abort('timeout'),
      )
      const results = output.results.map((item) => ({
        ...item,
        provider: item.provider ?? backend.name,
        sourceId: item.sourceId ?? this.canonicalizeUrl(item.url),
      }))
      const empty = results.length === 0
      return {
        diagnostic: {
          backendAttemptId,
          name: backend.name,
          status: empty ? 'empty' : 'succeeded',
          durationMs: Math.max(0, performance.now() - startedAt),
          resultCount: results.length,
          sourceIds: results.map((item) => item.sourceId ?? item.url),
          ...(empty ? { errorCode: 'empty-results', fallbackReason: 'empty-results' } : {}),
        },
        result: {
          name: backend.name,
          results,
        },
      }
    } catch (error) {
      const timedOut = error instanceof BackendTimeoutError
      const message = error instanceof Error ? error.message : String(error)
      const errorCode = timedOut ? 'timeout' : 'backend-error'
      return {
        diagnostic: {
          backendAttemptId,
          name: backend.name,
          status: timedOut ? 'timeout' : 'failed',
          durationMs: Math.max(0, performance.now() - startedAt),
          resultCount: 0,
          sourceIds: [],
          errorCode,
          fallbackReason: errorCode,
        },
        error: message,
      }
    } finally {
      externalSignal?.removeEventListener('abort', onExternalAbort)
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

  private rankResults(
    items: readonly WebSearchResultItem[],
    maxResults: number,
  ): WebSearchResultItem[] {
    if (items.length === 0) {
      return []
    }
    const byCanonicalUrl = new Map(
      items.map((item) => [this.canonicalizeUrl(item.url), item] as const),
    )
    const ranked = rankSearchSources(
      items.map((item, index) => ({
        ...(item.sourceId === undefined ? {} : { sourceId: item.sourceId }),
        title: item.title,
        url: item.url,
        ...(item.provider === undefined ? {} : { provider: item.provider }),
        rank: item.rank ?? index + 1,
        ...(item.score === undefined ? {} : { score: item.score }),
        ...(item.finalUrl === undefined ? {} : { finalUrl: item.finalUrl }),
        ...(item.canonicalUrl === undefined ? {} : { canonicalUrl: item.canonicalUrl }),
        ...(item.redirectChain === undefined ? {} : { redirectChain: item.redirectChain }),
        ...(item.contentDigest === undefined ? {} : { contentDigest: item.contentDigest }),
        ...(item.domain === undefined ? {} : { domain: item.domain }),
        ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt }),
        ...(item.updatedAt === undefined ? {} : { updatedAt: item.updatedAt }),
        ...(item.quality === undefined ? {} : { quality: item.quality }),
      })),
      {
        maxResults,
        ...(this.preferredDomains === undefined ? {} : { preferredDomains: this.preferredDomains }),
        ...(this.freshnessWeight === undefined ? {} : { freshnessWeight: this.freshnessWeight }),
        ...(this.freshnessReferenceTimeMs === undefined
          ? {}
          : { freshnessReferenceTimeMs: this.freshnessReferenceTimeMs }),
        canonicalizeUrl: this.canonicalizeUrl,
      },
    )

    return ranked.map((source) => {
      const original = byCanonicalUrl.get(source.url)
      return {
        ...(original ?? { title: source.title, url: source.url }),
        sourceId: source.sourceId ?? original?.sourceId ?? source.canonicalUrl ?? source.url,
        title: original?.title ?? source.title,
        url: original?.url ?? source.url,
        ...(source.finalUrl === undefined ? {} : { finalUrl: source.finalUrl }),
        ...(source.canonicalUrl === undefined ? {} : { canonicalUrl: source.canonicalUrl }),
        ...(source.redirectChain === undefined ? {} : { redirectChain: source.redirectChain }),
        ...(source.contentDigest === undefined ? {} : { contentDigest: source.contentDigest }),
        ...(source.publishedAt === undefined ? {} : { publishedAt: source.publishedAt }),
        ...(source.updatedAt === undefined ? {} : { updatedAt: source.updatedAt }),
        ...(source.freshness === undefined ? {} : { freshness: source.freshness }),
        provider: source.provider,
        rank: source.rank,
        domain: source.domain,
        quality: source.quality,
        sourceIndependence: source.sourceIndependence,
        sourceIndependenceGroup: source.sourceIndependenceGroup,
        rankingScore: source.score,
        rankingReasons: source.reasons,
      }
    })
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

function createDiagnostics(
  backends: readonly WebSearchBackendDiagnostic[],
  successes: readonly BackendResult[],
  results: readonly WebSearchResultItem[],
  failureCount: number,
  canonicalizeUrl: (url: string) => string,
): WebSearchDiagnostics {
  const discoveredCount = successes.reduce((total, backend) => total + backend.results.length, 0)
  const uniqueUrls = new Set(
    successes.flatMap((backend) => backend.results.map((item) => canonicalizeUrl(item.url))),
  )
  const droppedReasons: Record<string, number> = {}
  const duplicateCount = discoveredCount - uniqueUrls.size
  const limitedCount = uniqueUrls.size - results.length
  if (duplicateCount > 0) {
    droppedReasons['duplicate-url'] = duplicateCount
  }
  if (limitedCount > 0) {
    droppedReasons['max-results'] = limitedCount
  }

  let fallback: WebSearchFallbackReason | undefined
  if (failureCount > 0 && successes.length > 0) {
    fallback = 'partial-results'
  } else if (successes.length === 0) {
    fallback = 'all-backends-failed'
  } else if (discoveredCount === 0) {
    fallback = 'empty-results'
  }

  const recall: RecallObservation = createRecallObservation({
    stage: 'search',
    discoveredCount,
    retainedCount: results.length,
    droppedReasons,
  })

  return {
    backends,
    recall,
    ...(fallback === undefined ? {} : { fallback }),
  }
}

function clampMaxResults(value: number): number {
  return Math.max(1, Math.min(10, Math.round(value)))
}

function resolveBackendTimeout(
  inputTimeoutMs: number | undefined,
  backendTimeoutMs: number | undefined,
): number {
  const inputTimeout = normalizeOptionalPositiveTimeout(inputTimeoutMs)
  const backendTimeout = normalizeOptionalPositiveTimeout(backendTimeoutMs)
  if (inputTimeout !== undefined && backendTimeout !== undefined) {
    return Math.min(inputTimeout, backendTimeout)
  }
  return inputTimeout ?? backendTimeout ?? 15_000
}

function normalizeOptionalPositiveTimeout(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return undefined
  }
  return Math.max(1, Math.floor(value))
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new BackendTimeoutError(message))
          onTimeout?.()
        }, timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

class BackendTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackendTimeoutError'
  }
}

function skippedOutcome(name: string): BackendOutcome {
  return {
    diagnostic: {
      backendAttemptId: randomUUID(),
      name,
      status: 'skipped',
      durationMs: 0,
      resultCount: 0,
      sourceIds: [],
      errorCode: 'fanout-limited',
      fallbackReason: 'fanout-limited',
      health: 'degraded',
    },
  }
}

function fallbackSkippedOutcome(name: string): BackendOutcome {
  return {
    diagnostic: {
      backendAttemptId: randomUUID(),
      name,
      status: 'skipped',
      durationMs: 0,
      resultCount: 0,
      sourceIds: [],
      errorCode: 'fallback-skipped',
      fallbackReason: 'primary-succeeded',
      health: 'unknown',
    },
  }
}

function withHealth(outcome: BackendOutcome, slowThresholdMs: number): BackendOutcome {
  const health =
    outcome.diagnostic.status === 'timeout' || outcome.diagnostic.status === 'failed'
      ? 'degraded'
      : outcome.diagnostic.durationMs >= slowThresholdMs
        ? 'degraded'
        : 'healthy'
  return {
    ...outcome,
    diagnostic: {
      ...outcome.diagnostic,
      health,
    },
  }
}

function collectFallbackFailures(outcomes: readonly BackendOutcome[]): string[] {
  const failures: string[] = []
  for (const outcome of outcomes) {
    if (outcome.error !== undefined) {
      failures.push(`${outcome.diagnostic.name}: ${outcome.error}`)
    } else if (outcome.diagnostic.status === 'empty') {
      failures.push(`${outcome.diagnostic.name}: no results`)
    }
  }
  return failures
}

function normalizeFanout(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return Math.max(1, fallback)
  }
  return Math.max(1, Math.min(Math.max(1, fallback), Math.floor(value)))
}

function normalizeSlowThreshold(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 1500
  }
  return Math.max(0, value)
}

function countUniqueCandidates(
  successes: readonly BackendResult[],
  maxResults: number,
  canonicalizeUrl: (url: string) => string,
): number {
  const seen = new Set<string>()
  for (const success of successes) {
    for (const item of success.results) {
      seen.add(canonicalizeUrl(item.url))
      if (seen.size >= maxResults) {
        return seen.size
      }
    }
  }
  return seen.size
}
