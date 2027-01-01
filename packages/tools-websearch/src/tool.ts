import { createHash } from 'node:crypto'
import {
  canonicalizeToolUrl,
  createBudgetExhaustedToolResult,
  createDuplicateToolResult,
  createRecallObservation,
  estimateTextTokens,
  resolveToolProfileBudget,
} from '@crawler-agent/core/index.js'
import type {
  RecallObservation,
  ToolDefinition,
  ToolExecutionContext,
  ToolResult,
  ToolResultSource,
} from '@crawler-agent/core/index.js'
import type {
  WebSearchClient,
  WebSearchDiagnostics,
  WebSearchOutput,
  WebSearchResultEnvelope,
  WebSearchResultEnvelopeArtifact,
  WebSearchResultItem,
  WebSearchToolOptions,
} from './types.js'

export const DEFAULT_WEBSEARCH_MAX_SNIPPET_BYTES = 480
export const DEFAULT_WEBSEARCH_MAX_RESULT_BYTES = 6_144
export const DEFAULT_WEBSEARCH_MAX_RESULTS = 8

interface ProviderSearchResultItem {
  readonly title: string
  readonly url: string
  readonly snippet?: string
}

interface ProjectedResult {
  readonly item: ProviderSearchResultItem
  readonly source: ToolResultSource
  readonly snippetTruncated: boolean
  readonly snippetDroppedBytes: number
}

interface ProjectionContext {
  readonly output: WebSearchOutput
  readonly projected: readonly ProjectedResult[]
  readonly snippetTruncated: boolean
  readonly snippetDroppedBytes: number
  readonly maxResultBytes: number
  readonly artifact?: WebSearchResultEnvelopeArtifact
}

interface BuiltContent {
  readonly content: string
  readonly diagnostics: WebSearchDiagnostics
  readonly retainedCount: number
  readonly contentTruncated: boolean
}

export function createWebSearchTool(
  client: WebSearchClient,
  options: WebSearchToolOptions = {},
): ToolDefinition {
  const configuredSnippetBytes =
    options.maxSnippetBytes === undefined
      ? undefined
      : normalizeBudget(
          options.maxSnippetBytes,
          DEFAULT_WEBSEARCH_MAX_SNIPPET_BYTES,
          'maxSnippetBytes',
        )
  const configuredResultBytes =
    options.maxResultBytes === undefined
      ? undefined
      : normalizeBudget(
          options.maxResultBytes,
          DEFAULT_WEBSEARCH_MAX_RESULT_BYTES,
          'maxResultBytes',
        )

  return {
    name: 'websearch',
    description: 'Search the public web and return titles, URLs, and short snippets.',
    readOnly: true,
    parallelSafe: true,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query.' },
        maxResults: {
          type: 'integer',
          description: 'Maximum results, between 1 and 10 (default 8).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    async execute(input, context) {
      const query = typeof input.query === 'string' ? input.query : ''
      if (!query.trim()) {
        return { content: 'query must not be blank', isError: true }
      }
      if (context?.runState !== undefined) {
        const claim = context.runState.claimSearch(query)
        if (claim.status === 'duplicate') {
          return createDuplicateToolResult(claim)
        }
        if (claim.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(claim)
        }
      }
      const maxResults = resolveMaxResults(input.maxResults)
      const profileBudget = resolveToolProfileBudget(context?.runState?.budget.profile)
      const maxSnippetBytes = Math.min(
        configuredSnippetBytes ?? profileBudget.maxSearchSnippetBytes,
        profileBudget.maxSearchSnippetBytes,
      )
      const maxResultBytes = Math.min(
        configuredResultBytes ?? profileBudget.maxSearchResultBytes,
        profileBudget.maxSearchResultBytes,
      )
      const output = await client.search({
        query,
        maxResults,
        timeoutMs: profileBudget.maxSearchTimeoutMs,
        ...(context?.signal === undefined ? {} : { signal: context.signal }),
      })
      return buildToolResult(output, maxSnippetBytes, maxResultBytes, context)
    },
  }
}

function resolveMaxResults(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_WEBSEARCH_MAX_RESULTS
  }
  return Math.max(1, Math.min(10, Math.round(value)))
}

async function buildToolResult(
  output: WebSearchOutput,
  maxSnippetBytes: number,
  maxResultBytes: number,
  context: ToolExecutionContext | undefined,
): Promise<ToolResult> {
  const rawContent = JSON.stringify(output, null, 2)
  const rawResultBytes = Buffer.byteLength(rawContent, 'utf8')
  const projected = output.results.map((item) => projectResult(item, maxSnippetBytes))
  const snippetTruncated = projected.some((result) => result.snippetTruncated)
  const snippetDroppedBytes = projected.reduce(
    (total, result) => total + result.snippetDroppedBytes,
    0,
  )
  const probe = buildProjectedContent(
    {
      output,
      projected,
      snippetTruncated,
      snippetDroppedBytes,
      maxResultBytes,
    },
    projected.length,
  )
  const needsArtifact =
    snippetTruncated || Buffer.byteLength(probe.content, 'utf8') > maxResultBytes

  let artifact: WebSearchResultEnvelopeArtifact | undefined
  let artifactRefs: readonly string[] = []
  if (needsArtifact) {
    if (context?.artifactStore === undefined) {
      artifact = { status: 'unavailable' }
    } else {
      try {
        const stored = await context.artifactStore.put(rawContent)
        artifact = {
          status: stored.status,
          ref: stored.ref,
          bytes: stored.bytes,
          estimatedTokens: stored.estimatedTokens,
        }
        artifactRefs = [stored.ref]
      } catch (error) {
        artifact = {
          status: 'failed',
          message: truncateUtf8(errorMessage(error), 200),
        }
      }
    }
  }

  const projection: ProjectionContext = {
    output,
    projected,
    snippetTruncated,
    snippetDroppedBytes,
    maxResultBytes,
    ...(artifact === undefined ? {} : { artifact }),
  }
  const chosen = chooseContentWithinBudget(projection)
  const built = chosen ?? buildFallbackContent(projection)
  const providerContextBytes = Buffer.byteLength(built.content, 'utf8')
  const truncated =
    snippetTruncated || built.contentTruncated || built.retainedCount < projected.length

  return {
    content: built.content,
    rawResultBytes,
    providerContextBytes,
    estimatedTokens: estimateTextTokens(built.content),
    truncated,
    terminationReason: truncated ? 'size-limit' : 'completed',
    artifactRefs,
    sources: projected.slice(0, built.retainedCount).map((result) => result.source),
    diagnostics: built.diagnostics,
  }
}

function chooseContentWithinBudget(projection: ProjectionContext): BuiltContent | undefined {
  for (let retainedCount = projection.projected.length; retainedCount >= 0; retainedCount--) {
    const built = buildProjectedContent(projection, retainedCount)
    if (Buffer.byteLength(built.content, 'utf8') <= projection.maxResultBytes) {
      return built
    }
  }
  return undefined
}

function buildProjectedContent(projection: ProjectionContext, retainedCount: number): BuiltContent {
  const droppedCount = projection.projected.length - retainedCount
  const recall = buildRecall(projection.output, retainedCount, droppedCount)
  const diagnostics = buildDiagnostics(projection, recall, droppedCount)
  const truncated = projection.snippetTruncated || droppedCount > 0
  const finalOutput = {
    provider: projection.output.provider,
    query: projection.output.query,
    results: projection.projected.slice(0, retainedCount).map((result) => result.item),
    recovery: buildRecovery(projection, droppedCount, truncated),
  }
  return {
    content: JSON.stringify(finalOutput),
    diagnostics,
    retainedCount,
    contentTruncated: false,
  }
}

function buildFallbackContent(projection: ProjectionContext): BuiltContent {
  const droppedCount = projection.projected.length
  const recall = buildRecall(projection.output, 0, droppedCount)
  const diagnostics = buildDiagnostics(projection, recall, droppedCount)
  const fallbackOutput = {
    provider: truncateUtf8(projection.output.provider, 128),
    query: truncateUtf8(projection.output.query, 512),
    results: [],
    recovery: buildRecovery(projection, droppedCount, true),
  }
  let content = JSON.stringify(fallbackOutput)
  if (Buffer.byteLength(content, 'utf8') > projection.maxResultBytes) {
    content = truncateUtf8(content, projection.maxResultBytes)
  }
  return {
    content,
    diagnostics,
    retainedCount: 0,
    contentTruncated: true,
  }
}

function buildRecovery(
  projection: ProjectionContext,
  droppedCount: number,
  truncated: boolean,
): Record<string, unknown> {
  return {
    truncated,
    ...(projection.snippetTruncated ? { snippetTruncated: true } : {}),
    ...(droppedCount > 0 ? { droppedResults: droppedCount } : {}),
    ...(projection.artifact?.ref === undefined
      ? projection.artifact === undefined
        ? {}
        : { artifactStatus: projection.artifact.status }
      : { artifactRef: projection.artifact.ref }),
  }
}

function buildDiagnostics(
  projection: ProjectionContext,
  recall: RecallObservation,
  droppedCount: number,
): WebSearchDiagnostics {
  const base = projection.output.diagnostics
  const envelope = buildResultEnvelope(projection.artifact, projection, droppedCount)
  return {
    ...(base ?? {}),
    backends: base?.backends ?? [],
    recall,
    ...(projection.output.failures === undefined ? {} : { failures: projection.output.failures }),
    snippetTruncated: projection.snippetTruncated,
    resultsTruncated: droppedCount > 0,
    ...(envelope === undefined ? {} : { resultEnvelope: envelope }),
  }
}

function buildResultEnvelope(
  artifact: WebSearchResultEnvelopeArtifact | undefined,
  projection: ProjectionContext,
  droppedCount: number,
): WebSearchResultEnvelope | undefined {
  if (artifact === undefined && droppedCount === 0 && projection.snippetDroppedBytes === 0) {
    return undefined
  }
  return {
    ...(artifact === undefined ? {} : { artifact }),
    ...(projection.snippetDroppedBytes > 0
      ? { droppedSnippetBytes: projection.snippetDroppedBytes }
      : {}),
    ...(droppedCount > 0 ? { droppedResults: droppedCount } : {}),
  }
}

function buildRecall(
  output: WebSearchOutput,
  retainedCount: number,
  droppedCount: number,
): RecallObservation {
  const base =
    output.diagnostics?.recall ??
    createRecallObservation({
      stage: 'search',
      discoveredCount: output.results.length,
      retainedCount: output.results.length,
      droppedReasons: {},
    })
  const droppedReasons: Record<string, number> = { ...base.droppedReasons }
  if (droppedCount > 0) {
    droppedReasons['result-budget'] = (droppedReasons['result-budget'] ?? 0) + droppedCount
  }
  return createRecallObservation({
    stage: 'search',
    discoveredCount: base.discoveredCount,
    retainedCount: Math.max(0, Math.min(base.retainedCount, retainedCount)),
    droppedReasons,
  })
}

function projectResult(item: WebSearchResultItem, maxSnippetBytes: number): ProjectedResult {
  const normalizedSnippet =
    item.snippet === undefined ? undefined : collapseWhitespace(item.snippet)
  const snippetTruncated =
    normalizedSnippet !== undefined &&
    Buffer.byteLength(normalizedSnippet, 'utf8') > maxSnippetBytes
  const boundedSnippet =
    normalizedSnippet === undefined ? undefined : truncateUtf8(normalizedSnippet, maxSnippetBytes)
  const snippetDroppedBytes =
    normalizedSnippet === undefined || boundedSnippet === undefined
      ? 0
      : Buffer.byteLength(normalizedSnippet, 'utf8') - Buffer.byteLength(boundedSnippet, 'utf8')
  const projectedItem: ProviderSearchResultItem = {
    title: item.title,
    url: item.url,
    ...(boundedSnippet === undefined ? {} : { snippet: boundedSnippet }),
  }
  return {
    item: projectedItem,
    source: createSource(item, boundedSnippet),
    snippetTruncated,
    snippetDroppedBytes,
  }
}

function createSource(
  item: WebSearchResultItem,
  boundedSnippet: string | undefined,
): ToolResultSource {
  const canonicalUrl = normalizeHttpUrl(item.canonicalUrl ?? item.finalUrl ?? item.url)
  const sourceId = nonEmpty(item.sourceId) ?? canonicalUrl ?? item.url.trim()
  const finalUrl = nonEmpty(item.finalUrl)
  const redirectChain = uniqueStrings(
    (item.redirectChain ?? [])
      .map((value) => normalizeHttpUrl(value))
      .filter((value): value is string => value !== undefined),
  )
  const contentDigest = nonEmpty(item.contentDigest) ?? digestSearchResult(item)
  const domain =
    normalizeDomain(nonEmpty(item.domain)) ?? normalizeDomain(hostnameFromUrl(canonicalUrl))
  const publishedAt = nonEmpty(item.publishedAt)
  const updatedAt = nonEmpty(item.updatedAt)
  const score = item.rankingScore ?? item.score

  return {
    sourceId,
    title: item.title,
    url: item.url,
    ...(finalUrl === undefined ? {} : { finalUrl }),
    ...(canonicalUrl === undefined ? {} : { canonicalUrl }),
    ...(redirectChain.length === 0 ? {} : { redirectChain }),
    contentDigest,
    ...(domain === undefined ? {} : { domain }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(boundedSnippet === undefined ? {} : { snippet: boundedSnippet }),
    ...(item.provider === undefined ? {} : { provider: item.provider }),
    ...(score === undefined ? {} : { score }),
    ...(item.rank === undefined ? {} : { rank: item.rank }),
  }
}

function digestSearchResult(item: WebSearchResultItem): string {
  const snippet = item.snippet === undefined ? '' : collapseWhitespace(item.snippet)
  const content = `${item.title.normalize('NFC')}\n${item.url.trim()}\n${snippet}`
  return `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`
}

function normalizeBudget(value: number | undefined, fallback: number, field: string): number {
  if (value === undefined) {
    return fallback
  }
  if (!Number.isFinite(value) || value < 1) {
    throw new RangeError(`${field} must be a positive finite number`)
  }
  return Math.floor(value)
}

function collapseWhitespace(value: string): string {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim()
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return ''
  }
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) {
    return value
  }
  let bytes = 0
  let output = ''
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    if (bytes + characterBytes > maxBytes) {
      break
    }
    output += character
    bytes += characterBytes
  }
  return output
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed
}

function normalizeDomain(domain: string | undefined): string | undefined {
  const normalized = domain
    ?.trim()
    .toLowerCase()
    .replace(/^www\./u, '')
  return normalized === undefined || normalized.length === 0 ? undefined : normalized
}

function normalizeHttpUrl(value: string | undefined): string | undefined {
  const nonEmptyValue = nonEmpty(value)
  if (nonEmptyValue === undefined) {
    return undefined
  }
  const normalized = canonicalizeToolUrl(nonEmptyValue)
  try {
    const url = new URL(normalized)
    return url.protocol === 'http:' || url.protocol === 'https:' ? normalized : undefined
  } catch {
    return undefined
  }
}

function hostnameFromUrl(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined
  }
  try {
    return new URL(value).hostname
  } catch {
    return undefined
  }
}

function uniqueStrings(values: readonly string[]): readonly string[] {
  const output: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    if (value.length > 0 && !seen.has(value)) {
      seen.add(value)
      output.push(value)
    }
  }
  return output
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
