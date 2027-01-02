import { createHash } from 'node:crypto'
import { estimateTextTokens } from '../context/token-estimate.js'
import { resolveToolProfileBudget } from '../context/tool-profile-budget.js'
import type {
  FetchRecoveryReference,
  ExtractAttemptClaim,
  ProcessToolResultOptions,
  ResolvedRunBudget,
  RunBudgetLimits,
  RunBudgetOverride,
  RunBudgetProfileInput,
  RunBudgetProfileName,
  RunBudgetResource,
  ToolBudgetExhausted,
  ToolCall,
  ToolExecutionContext,
  ToolExecutionOptions,
  ToolPropertySchema,
  ToolResult,
  ToolRunClaim,
  ToolRunState,
  ToolRunUsage,
} from './types.js'
import type { ToolRegistry } from './registry.js'
import { processToolResult } from './results.js'

const DEFAULT_RUN_BUDGET_PROFILE: RunBudgetProfileName = 'balanced'
const MAX_SEEN_QUERIES = 512
const MAX_SEEN_URLS = 512
const MAX_SEEN_EXTRACTS = 512
const NEAR_QUERY_THRESHOLD = 0.8
const TRACKING_QUERY_PARAMS = new Set([
  'dclid',
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'mkt_tok',
  'msclkid',
  'yclid',
  '_ga',
  '_gl',
])

export const BALANCED_RUN_BUDGET: RunBudgetLimits = Object.freeze({
  maxSearches: 8,
  maxFetches: 8,
  maxRedirects: 12,
  maxContextBytes: 32_768,
  maxContextTokens: 8_192,
  maxRetrievalRounds: 2,
  maxWallTimeMs: 60_000,
  maxParallelReadOnlyCalls: 2,
})

export const HIGH_RECALL_RUN_BUDGET: RunBudgetLimits = Object.freeze({
  maxSearches: 16,
  maxFetches: 16,
  maxRedirects: 24,
  maxContextBytes: 65_536,
  maxContextTokens: 16_384,
  maxRetrievalRounds: 3,
  maxWallTimeMs: 120_000,
  maxParallelReadOnlyCalls: 3,
})

export function resolveRunBudget(
  profileInput?: RunBudgetProfileInput,
  override?: RunBudgetOverride,
  budget?: RunBudgetOverride,
): ResolvedRunBudget {
  const requestedProfile =
    typeof profileInput === 'string'
      ? profileInput
      : (profileInput?.name ?? profileInput?.profile ?? DEFAULT_RUN_BUDGET_PROFILE)
  const profile: RunBudgetProfileName =
    requestedProfile === 'high-recall' ? 'high-recall' : DEFAULT_RUN_BUDGET_PROFILE
  const base = profile === 'high-recall' ? HIGH_RECALL_RUN_BUDGET : BALANCED_RUN_BUDGET
  const profileOverrides =
    typeof profileInput === 'object' && profileInput !== null ? budgetOverrides(profileInput) : {}
  const limits = normalizeRunBudgetLimits({
    ...base,
    ...profileOverrides,
    ...budgetOverrides(override),
    ...budgetOverrides(budget),
  })
  return { profile, limits }
}

export function normalizeToolSearchQuery(query: string): string {
  return query.trim().replace(/\s+/gu, ' ').toLowerCase()
}

export function canonicalizeToolUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  try {
    const url = new URL(trimmed)
    url.hash = ''
    url.hostname = url.hostname.toLowerCase()
    if (
      (url.protocol === 'http:' && url.port === '80') ||
      (url.protocol === 'https:' && url.port === '443')
    ) {
      url.port = ''
    }
    for (const key of [...url.searchParams.keys()]) {
      const normalizedKey = key.toLowerCase()
      if (normalizedKey.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(normalizedKey)) {
        url.searchParams.delete(key)
      }
    }
    if (url.search === '' && url.href.endsWith('?')) {
      url.search = ''
    }
    return url.toString()
  } catch {
    const hashIndex = trimmed.indexOf('#')
    return hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed
  }
}

export function createToolRunState(
  resolved: ResolvedRunBudget = resolveRunBudget(),
  options: { readonly now?: () => number } = {},
): ToolRunState {
  const now = options.now ?? (() => performance.now())
  const startedAt = now()
  const seenQueries: Array<{
    readonly normalized: string
    readonly digest: string
    readonly features: ReadonlySet<string>
  }> = []
  const seenUrls = new Map<
    string,
    { readonly digest: string; readonly recovery?: FetchRecoveryReference }
  >()
  const seenExtracts = new Map<string, string>()
  const extractAttemptsBySnapshot = new Map<string, number>()
  let searches = 0
  let fetches = 0
  let redirects = 0
  let contextBytes = 0
  let contextTokens = 0
  let retrievalRounds = 0
  let extractAttempts = 0

  const elapsedMs = (): number => Math.max(0, now() - startedAt)
  const limits = resolved.limits

  const snapshot = (): ToolRunUsage => ({
    searches,
    fetches,
    redirects,
    contextBytes,
    contextTokens,
    retrievalRounds,
    elapsedMs: elapsedMs(),
  })

  const exhausted = (resource: RunBudgetResource, used: number): ToolBudgetExhausted => ({
    status: 'budget-exhausted',
    resource,
    limit: limits[resource],
    used,
  })

  const check = (resource: RunBudgetResource): ToolRunClaim => {
    const used =
      resource === 'maxSearches'
        ? searches
        : resource === 'maxFetches'
          ? fetches
          : resource === 'maxRedirects'
            ? redirects
            : resource === 'maxContextBytes'
              ? contextBytes
              : resource === 'maxContextTokens'
                ? contextTokens
                : resource === 'maxRetrievalRounds'
                  ? retrievalRounds
                  : elapsedMs()
    if (used >= limits[resource]) {
      return exhausted(resource, Math.min(used, limits[resource]))
    }
    return { status: 'allowed' }
  }

  return {
    budget: resolved,
    get usage() {
      return snapshot()
    },
    claimSearch(query) {
      const normalized = normalizeToolSearchQuery(query)
      const digest = budgetDigest('query', normalized)
      for (const seen of seenQueries) {
        if (seen.normalized === normalized) {
          return {
            status: 'duplicate',
            kind: 'exact',
            duplicateOf: seen.digest,
            similarity: 1,
          }
        }
      }
      const features = queryFeatures(normalized)
      let best: { digest: string; similarity: number } | undefined
      for (const seen of seenQueries) {
        const similarity = jaccard(features, seen.features)
        if (
          similarity >= NEAR_QUERY_THRESHOLD &&
          (best === undefined || similarity > best.similarity)
        ) {
          best = { digest: seen.digest, similarity: Math.min(0.999999, similarity) }
        }
      }
      if (best !== undefined) {
        return {
          status: 'duplicate',
          kind: 'near',
          duplicateOf: best.digest,
          similarity: best.similarity,
        }
      }
      for (const resource of [
        'maxWallTimeMs',
        'maxSearches',
        'maxContextBytes',
        'maxContextTokens',
      ] as const) {
        const denied = check(resource)
        if (denied.status === 'budget-exhausted') {
          return denied
        }
      }
      searches++
      rememberBounded(seenQueries, { normalized, digest, features }, MAX_SEEN_QUERIES)
      return { status: 'allowed' }
    },
    claimFetch(url) {
      const canonical = canonicalizeToolUrl(url)
      const existing = seenUrls.get(canonical)
      if (existing !== undefined) {
        return {
          status: 'duplicate',
          kind: 'exact',
          duplicateOf: existing.digest,
          similarity: 1,
          ...(existing.recovery === undefined ? {} : { recovery: existing.recovery }),
        }
      }
      for (const resource of [
        'maxWallTimeMs',
        'maxFetches',
        'maxRedirects',
        'maxContextBytes',
        'maxContextTokens',
      ] as const) {
        const denied = check(resource)
        if (denied.status === 'budget-exhausted') {
          return denied
        }
      }
      fetches++
      const digest = budgetDigest('url', canonical)
      seenUrls.set(canonical, { digest })
      if (seenUrls.size > MAX_SEEN_URLS) {
        const oldest = seenUrls.keys().next()
        if (!oldest.done) {
          seenUrls.delete(oldest.value)
        }
      }
      return { status: 'allowed' }
    },
    releaseFetchClaim(url) {
      return seenUrls.delete(canonicalizeToolUrl(url))
    },
    recordFetchSnapshot(url, recovery) {
      const canonical = canonicalizeToolUrl(url)
      const existing = seenUrls.get(canonical)
      if (existing === undefined) return
      seenUrls.set(canonical, { digest: existing.digest, recovery })
    },
    claimExtract(queryKey) {
      const normalized = queryKey.trim()
      const existing = seenExtracts.get(normalized)
      if (existing !== undefined) {
        return {
          status: 'duplicate',
          kind: 'exact',
          duplicateOf: existing,
          similarity: 1,
        }
      }
      const digest = budgetDigest('extract', normalized)
      seenExtracts.set(normalized, digest)
      if (seenExtracts.size > MAX_SEEN_EXTRACTS) {
        const oldest = seenExtracts.keys().next()
        if (!oldest.done) {
          seenExtracts.delete(oldest.value)
        }
      }
      return { status: 'allowed' }
    },
    claimExtractAttempt(snapshotId, limits) {
      const key = snapshotId.trim() || 'unknown'
      const maxCalls = normalizeAttemptLimit(limits.maxCalls)
      const maxCallsPerSnapshot = normalizeAttemptLimit(limits.maxCallsPerSnapshot)
      if (extractAttempts >= maxCalls) {
        return {
          status: 'budget-exhausted',
          scope: 'run',
          limit: maxCalls,
          used: extractAttempts,
        }
      }
      const snapshotUsed = extractAttemptsBySnapshot.get(key) ?? 0
      if (snapshotUsed >= maxCallsPerSnapshot) {
        return {
          status: 'budget-exhausted',
          scope: 'snapshot',
          limit: maxCallsPerSnapshot,
          used: snapshotUsed,
        }
      }
      extractAttempts++
      extractAttemptsBySnapshot.set(key, snapshotUsed + 1)
      if (extractAttemptsBySnapshot.size > MAX_SEEN_EXTRACTS) {
        const oldest = extractAttemptsBySnapshot.keys().next()
        if (!oldest.done) {
          extractAttemptsBySnapshot.delete(oldest.value)
        }
      }
      return { status: 'allowed' } satisfies ExtractAttemptClaim
    },
    recordRedirects(count) {
      const safeCount = normalizeNonNegativeInteger(count)
      if (safeCount === 0) {
        return { status: 'allowed' }
      }
      if (redirects + safeCount > limits.maxRedirects) {
        redirects = limits.maxRedirects
        return exhausted('maxRedirects', redirects)
      }
      redirects += safeCount
      return { status: 'allowed' }
    },
    checkBudget(resource) {
      return check(resource)
    },
    consumeContext(bytes, tokens) {
      const safeBytes = normalizeNonNegativeInteger(bytes)
      const safeTokens = normalizeNonNegativeInteger(tokens)
      if (contextBytes + safeBytes > limits.maxContextBytes) {
        contextBytes = limits.maxContextBytes
        contextTokens = Math.min(limits.maxContextTokens, contextTokens + safeTokens)
        return exhausted('maxContextBytes', contextBytes)
      }
      if (contextTokens + safeTokens > limits.maxContextTokens) {
        contextBytes = Math.min(limits.maxContextBytes, contextBytes + safeBytes)
        contextTokens = limits.maxContextTokens
        return exhausted('maxContextTokens', contextTokens)
      }
      contextBytes += safeBytes
      contextTokens += safeTokens
      return { status: 'allowed' }
    },
    replaceContextUsage(bytes, tokens) {
      const safeBytes = normalizeNonNegativeInteger(bytes)
      const safeTokens = normalizeNonNegativeInteger(tokens)
      contextBytes = Math.min(limits.maxContextBytes, safeBytes)
      contextTokens = Math.min(limits.maxContextTokens, safeTokens)
      if (safeBytes > limits.maxContextBytes) return exhausted('maxContextBytes', contextBytes)
      if (safeTokens > limits.maxContextTokens) return exhausted('maxContextTokens', contextTokens)
      return { status: 'allowed' }
    },
    remainingRedirects() {
      return Math.max(0, limits.maxRedirects - redirects)
    },
    remainingContext() {
      return {
        bytes: Math.max(0, limits.maxContextBytes - contextBytes),
        tokens: Math.max(0, limits.maxContextTokens - contextTokens),
      }
    },
    remainingWallTimeMs() {
      return Math.max(0, limits.maxWallTimeMs - elapsedMs())
    },
    remainingFetches() {
      return Math.max(0, limits.maxFetches - fetches)
    },
    remainingSummary() {
      const remainingContext = {
        bytes: Math.max(0, limits.maxContextBytes - contextBytes),
        tokens: Math.max(0, limits.maxContextTokens - contextTokens),
      }
      return {
        searches: Math.max(0, limits.maxSearches - searches),
        fetches: Math.max(0, limits.maxFetches - fetches),
        wallTimeMs: Math.max(0, limits.maxWallTimeMs - elapsedMs()),
        contextBytes: remainingContext.bytes,
        contextTokens: remainingContext.tokens,
      }
    },
    recordRetrievalRound() {
      // Kept for trace/telemetry compatibility; maxRetrievalRounds is advisory only.
      retrievalRounds++
      return { status: 'allowed' }
    },
    snapshot,
    dispose() {
      seenQueries.length = 0
      seenUrls.clear()
      seenExtracts.clear()
      extractAttemptsBySnapshot.clear()
      extractAttempts = 0
    },
  }
}

export function createDuplicateToolResult(
  claim: Extract<ToolRunClaim, { readonly status: 'duplicate' }>,
): ToolResult {
  const recovery = claim.recovery
  const content = JSON.stringify({
    skipped: true,
    reason: claim.kind === 'exact' ? 'duplicate' : 'near-duplicate',
    duplicateOf: claim.duplicateOf,
    similarity: claim.similarity,
    ...(recovery?.snapshotId === undefined ? {} : { snapshotId: recovery.snapshotId }),
    ...(recovery?.finalUrl === undefined ? {} : { finalUrl: recovery.finalUrl }),
    ...(recovery?.snapshotId === undefined
      ? {}
      : {
          actionHint:
            'This URL was already fetched in this run. Continue with extract_content using the returned snapshotId instead of fetching again.',
        }),
  })
  const bytes = Buffer.byteLength(content, 'utf8')
  return {
    content,
    rawResultBytes: bytes,
    providerContextBytes: bytes,
    estimatedTokens: estimateTextTokens(content),
    truncated: false,
    terminationReason: 'completed',
    artifactRefs: [],
    duplicate: claim.kind,
    duplicateOf: claim.duplicateOf,
    duplicateSimilarity: claim.similarity,
  }
}

export function createBudgetExhaustedToolResult(
  budget: ToolBudgetExhausted,
  options: { readonly truncated?: boolean } = {},
): ToolResult {
  const content = JSON.stringify({
    skipped: true,
    reason: 'budget-exhausted',
    resource: budget.resource,
    limit: budget.limit,
    used: budget.used,
  })
  const bytes = Buffer.byteLength(content, 'utf8')
  return {
    content,
    isError: true,
    errorCode: 'budget-exhausted',
    rawResultBytes: bytes,
    providerContextBytes: bytes,
    estimatedTokens: estimateTextTokens(content),
    truncated: options.truncated === true,
    terminationReason: 'budget-exhausted',
    artifactRefs: [],
    diagnostics: {
      budgetExhausted: {
        resource: budget.resource,
        limit: budget.limit,
        used: budget.used,
      },
    },
  }
}

function budgetOverrides(input: RunBudgetOverride | undefined): RunBudgetOverride {
  if (input === undefined) {
    return {}
  }
  const finite = (value: number | undefined): number | undefined =>
    value !== undefined && Number.isFinite(value) ? value : undefined
  return {
    ...(finite(input.maxSearches) === undefined ? {} : { maxSearches: input.maxSearches }),
    ...(finite(input.maxFetches) === undefined ? {} : { maxFetches: input.maxFetches }),
    ...(finite(input.maxRedirects) === undefined ? {} : { maxRedirects: input.maxRedirects }),
    ...(finite(input.maxContextBytes) === undefined
      ? {}
      : { maxContextBytes: input.maxContextBytes }),
    ...(finite(input.maxContextTokens) === undefined
      ? {}
      : { maxContextTokens: input.maxContextTokens }),
    ...(finite(input.maxRetrievalRounds) === undefined
      ? {}
      : { maxRetrievalRounds: input.maxRetrievalRounds }),
    ...(finite(input.maxWallTimeMs) === undefined ? {} : { maxWallTimeMs: input.maxWallTimeMs }),
    ...(finite(input.maxParallelReadOnlyCalls) === undefined
      ? {}
      : { maxParallelReadOnlyCalls: input.maxParallelReadOnlyCalls }),
  }
}

function normalizeRunBudgetLimits(input: RunBudgetLimits): RunBudgetLimits {
  return {
    maxSearches: normalizeBudgetNumber(input.maxSearches, 0, 0),
    maxFetches: normalizeBudgetNumber(input.maxFetches, 0, 0),
    maxRedirects: normalizeBudgetNumber(input.maxRedirects, 0, 0),
    maxContextBytes: normalizeBudgetNumber(input.maxContextBytes, 0, 0),
    maxContextTokens: normalizeBudgetNumber(input.maxContextTokens, 0, 0),
    maxRetrievalRounds: normalizeBudgetNumber(input.maxRetrievalRounds, 0, 0),
    maxWallTimeMs: normalizeBudgetNumber(input.maxWallTimeMs, 0, 0),
    maxParallelReadOnlyCalls: normalizeBudgetNumber(input.maxParallelReadOnlyCalls, 1, 1),
  }
}

function normalizeBudgetNumber(value: number, fallback: number, minimum: number): number {
  if (!Number.isFinite(value)) {
    return fallback
  }
  return Math.max(minimum, Math.floor(value))
}

function normalizeAttemptLimit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0
  }
  return Math.floor(value)
}

function normalizeNonNegativeInteger(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.max(0, Math.floor(value))
}

function budgetDigest(prefix: string, value: string): string {
  const digest = createHash('sha256').update(`${prefix}\n${value}`, 'utf8').digest('hex')
  return `sha256:${digest}`
}

function queryFeatures(normalized: string): ReadonlySet<string> {
  const tokens = normalized.match(/[\p{L}\p{N}_]+/gu) ?? []
  if (tokens.length >= 2) {
    return new Set(tokens)
  }
  const characters = Array.from(normalized.replace(/\s+/gu, ''))
  if (characters.length <= 2) {
    return new Set(characters)
  }
  const features = new Set<string>()
  for (let index = 0; index + 1 < characters.length; index++) {
    const first = characters[index]
    const second = characters[index + 1]
    if (first !== undefined && second !== undefined) {
      features.add(`${first}${second}`)
    }
  }
  return features
}

function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 && right.size === 0) {
    return 1
  }
  if (left.size === 0 || right.size === 0) {
    return 0
  }
  let intersection = 0
  for (const feature of left) {
    if (right.has(feature)) {
      intersection++
    }
  }
  const union = left.size + right.size - intersection
  return union === 0 ? 1 : intersection / union
}

function rememberBounded<T>(values: T[], next: T, maxEntries: number): void {
  values.push(next)
  if (values.length > maxEntries) {
    values.shift()
  }
}

export interface ToolExecution {
  readonly call: ToolCall
  readonly result: ToolResult
  readonly durationMs: number
}

export interface ToolExecutor {
  execute(call: ToolCall, options?: ToolExecutionOptions): Promise<ToolExecution>
}

export interface ToolRuntime extends ToolExecutor {
  list(): readonly import('./types.js').ToolDefinition[]
}

export function createToolExecutor(registry: ToolRegistry, timeoutMs = 5000): ToolExecutor {
  return {
    async execute(call, options = {}) {
      const started = performance.now()
      const configuredTimeoutMs = Math.max(0, options.timeoutMs ?? timeoutMs)
      const profileTimeoutMs =
        options.runState === undefined
          ? undefined
          : resolveToolProfileBudget(options.runState.budget.profile).maxToolTimeoutMs
      const requestedTimeoutMs =
        profileTimeoutMs === undefined
          ? configuredTimeoutMs
          : Math.min(configuredTimeoutMs, profileTimeoutMs)
      const runRemainingMs = options.runState?.remainingWallTimeMs()
      const runWallBudgetBinds =
        runRemainingMs !== undefined && runRemainingMs <= requestedTimeoutMs
      const effectiveTimeoutMs = runWallBudgetBinds
        ? Math.max(0, runRemainingMs ?? 0)
        : requestedTimeoutMs
      const resultOptions = resolveResultOptions(options)
      const executionController = new AbortController()
      const externalSignal = options.signal
      const onExternalAbort = () => executionController.abort(externalSignal?.reason)
      if (externalSignal?.aborted) {
        onExternalAbort()
      } else {
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        throwIfExecutionCancelled(executionController.signal, externalSignal)
        if (options.runState !== undefined) {
          for (const resource of [
            'maxWallTimeMs',
            'maxContextBytes',
            'maxContextTokens',
          ] as const) {
            const exhausted = options.runState.checkBudget(resource)
            if (exhausted.status === 'budget-exhausted') {
              return {
                call,
                result: createBudgetExhaustedToolResult(exhausted),
                durationMs: performance.now() - started,
              }
            }
          }
        }
        const tool = registry.get(call.name)
        if (!tool) {
          return finalizeFailure(call, `tool not found: ${call.name}`, started, resultOptions)
        }
        assertObject(call.arguments)
        const validationError = validateArguments(call.arguments, tool.parameters)
        if (validationError) {
          return finalizeFailure(call, validationError, started, resultOptions)
        }
        throwIfExecutionCancelled(executionController.signal, externalSignal)
        let timedOut = false
        timer = setTimeout(() => {
          timedOut = true
          executionController.abort('timeout')
        }, effectiveTimeoutMs)
        const context: ToolExecutionContext = {
          signal: executionController.signal,
          timeoutMs: effectiveTimeoutMs,
          ...(options.artifactStore === undefined ? {} : { artifactStore: options.artifactStore }),
          ...(options.runState === undefined ? {} : { runState: options.runState }),
        }
        const rawResult = await waitForTool(
          Promise.resolve().then(() => tool.execute(call.arguments, context)),
          executionController.signal,
          () =>
            timedOut
              ? new ToolTimeoutError(effectiveTimeoutMs)
              : new ToolExecutionCancelledError(externalSignal?.reason),
        )
        const result =
          resultOptions === undefined
            ? rawResult
            : await processToolResult(rawResult, resultOptions)
        return { call, result, durationMs: performance.now() - started }
      } catch (error) {
        if (error instanceof ToolExecutionCancelledError) {
          throw error
        }
        if (error instanceof ToolTimeoutError) {
          if (options.runState !== undefined && runWallBudgetBinds) {
            const checked = options.runState.checkBudget('maxWallTimeMs')
            const budget: ToolBudgetExhausted =
              checked.status === 'budget-exhausted'
                ? checked
                : {
                    status: 'budget-exhausted',
                    resource: 'maxWallTimeMs',
                    limit: options.runState.budget.limits.maxWallTimeMs,
                    used: options.runState.budget.limits.maxWallTimeMs,
                  }
            return {
              call,
              result: createBudgetExhaustedToolResult(budget),
              durationMs: performance.now() - started,
            }
          }
          return finalizeFailure(call, error.message, started, resultOptions, 'timeout')
        }
        return finalizeFailure(
          call,
          error instanceof Error ? error.message : String(error),
          started,
          resultOptions,
        )
      } finally {
        clearTimeout(timer)
        externalSignal?.removeEventListener('abort', onExternalAbort)
      }
    },
  }
}

export function createToolRuntime(registry: ToolRegistry, timeoutMs = 5000): ToolRuntime {
  const executor = createToolExecutor(registry, timeoutMs)
  return {
    execute(call, options) {
      return executor.execute(call, options)
    },
    list() {
      return registry.list()
    },
  }
}

async function finalizeFailure(
  call: ToolCall,
  message: string,
  started: number,
  resultOptions: ProcessToolResultOptions | undefined,
  errorCode?: ToolResult['errorCode'],
): Promise<ToolExecution> {
  const rawResult: ToolResult = {
    content: message,
    isError: true,
    ...(errorCode === undefined ? {} : { errorCode }),
  }
  const result =
    resultOptions === undefined ? rawResult : await processToolResult(rawResult, resultOptions)
  return {
    call,
    result,
    durationMs: performance.now() - started,
  }
}

function resolveResultOptions(options: ToolExecutionOptions): ProcessToolResultOptions | undefined {
  if (
    options.resultBudget === undefined &&
    options.artifactStore === undefined &&
    options.deduplicator === undefined
  ) {
    return undefined
  }
  return {
    ...(options.resultBudget ?? {}),
    ...(options.artifactStore === undefined ? {} : { artifactStore: options.artifactStore }),
    ...(options.deduplicator === undefined ? {} : { deduplicator: options.deduplicator }),
  }
}

function validateArguments(
  values: Readonly<Record<string, unknown>>,
  schema: {
    readonly properties?: Readonly<Record<string, ToolPropertySchema>>
    readonly required?: readonly string[]
    readonly additionalProperties?: boolean
  },
): string | undefined {
  const required = schema.required ?? []
  const missing = required.filter((key) => values[key] === undefined)
  if (missing.length > 0) {
    return `missing required arguments: ${missing.join(', ')}`
  }

  const properties = schema.properties ?? {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) {
      continue
    }
    if (!Object.hasOwn(properties, key)) {
      if (schema.additionalProperties === false) {
        return `unexpected argument: ${key}`
      }
      continue
    }
    const propertySchema = properties[key]
    const error = propertySchema ? validateProperty(key, value, propertySchema) : undefined
    if (error) {
      return error
    }
  }
  return undefined
}

function validateProperty(
  path: string,
  value: unknown,
  schema: ToolPropertySchema,
): string | undefined {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `argument ${path} must be a string`
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return `argument ${path} must contain at least ${schema.minLength} character(s)`
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return `argument ${path} must contain at most ${schema.maxLength} character(s)`
      }
      if (schema.enum && !schema.enum.includes(value)) {
        return `argument ${path} must be one of: ${schema.enum.join(', ')}`
      }
      return undefined
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `argument ${path} must be a finite number`
      }
      return validateRange(path, value, schema.minimum, schema.maximum)
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return `argument ${path} must be an integer`
      }
      return validateRange(path, value, schema.minimum, schema.maximum)
    case 'boolean':
      return typeof value === 'boolean' ? undefined : `argument ${path} must be a boolean`
    case 'array': {
      if (!Array.isArray(value)) {
        return `argument ${path} must be an array`
      }
      for (let index = 0; index < value.length; index++) {
        const error = validateProperty(`${path}[${index}]`, value[index], schema.items)
        if (error) {
          return error
        }
      }
      return undefined
    }
    case 'object':
      return validateObjectProperty(path, value, schema)
  }
}

function validateObjectProperty(
  path: string,
  value: unknown,
  schema: Extract<ToolPropertySchema, { type: 'object' }>,
): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `argument ${path} must be an object`
  }
  const required = schema.required ?? []
  const missing = required.filter((key) => (value as Record<string, unknown>)[key] === undefined)
  if (missing.length > 0) {
    return `missing required arguments: ${missing.map((key) => `${path}.${key}`).join(', ')}`
  }
  const properties = schema.properties ?? {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child === undefined) {
      continue
    }
    if (!Object.hasOwn(properties, key)) {
      if (schema.additionalProperties === false) {
        return `unexpected argument: ${path}.${key}`
      }
      continue
    }
    const childSchema = properties[key]
    if (!childSchema) {
      continue
    }
    const error = validateProperty(`${path}.${key}`, child, childSchema)
    if (error) {
      return error
    }
  }
  return undefined
}

function validateRange(
  path: string,
  value: number,
  minimum: number | undefined,
  maximum: number | undefined,
): string | undefined {
  if (minimum !== undefined && value < minimum) {
    return `argument ${path} must be at least ${minimum}`
  }
  if (maximum !== undefined && value > maximum) {
    return `argument ${path} must be at most ${maximum}`
  }
  return undefined
}

function assertObject(value: unknown): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('arguments must be an object')
  }
}

export class ToolExecutionCancelledError extends Error {
  constructor(readonly cancelReason: unknown) {
    super('tool execution cancelled')
    this.name = 'ToolExecutionCancelledError'
  }
}

class ToolTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`tool timed out after ${timeoutMs}ms`)
    this.name = 'ToolTimeoutError'
  }
}

function throwIfExecutionCancelled(
  executionSignal: AbortSignal,
  externalSignal: AbortSignal | undefined,
): void {
  if (executionSignal.aborted && externalSignal?.aborted) {
    throw new ToolExecutionCancelledError(externalSignal.reason)
  }
}

function waitForTool<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  createAbortError: () => Error,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(createAbortError())
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const settle = (callback: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const onAbort = () => settle(() => reject(createAbortError()))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    )
    if (signal.aborted) {
      onAbort()
    }
  })
}
