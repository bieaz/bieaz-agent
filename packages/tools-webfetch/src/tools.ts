import { createHash } from 'node:crypto'
import {
  createBudgetExhaustedToolResult,
  createDuplicateToolResult,
  createRecallObservation,
  estimateTextTokens,
  resolveToolProfileBudget,
  type ExtractAttemptClaim,
  type RecallObservation,
  type ToolDefinition,
  type ToolExecutionContext,
  type ToolErrorCode,
  type ToolProfileBudget,
  type ToolResult,
} from '@crawler-agent/core/index.js'
import type { WebFetchClient } from './client.js'
import { WebFetchError } from './errors.js'
import { extractContentResult } from './extract.js'
import {
  classifyWebFetchFailure,
  fetchFailureTerminationReason,
  fetchFailureToolErrorCode,
  getRememberedDeterministicFailure,
  getHostFetchCooldown,
  type HostFetchCooldown,
  rememberDeterministicFailure,
  rememberTransientFetchFailure,
  type RememberedFetchFailure,
} from './failure-policy.js'
import { parseLinks } from './parse.js'
import { extractEmbeddedJsonBlocks } from './embedded-json.js'
import type { EmbeddedJsonKind } from './embedded-json.js'
import {
  buildCompactSearchIndex,
  extractStructuredRange,
  findTextOccurrences,
} from './range-extraction.js'
import type { CompactSearchIndex } from './range-extraction.js'
import type {
  StructuredRangeExtractionInput,
  StructuredRangeExtractionResult,
  StructuredRecoveryOutlineItem,
  StructuredRecoveryRangeHint,
} from './range-extraction.js'
import type { FirecrawlFallback } from './firecrawl-fallback.js'
import { PageSnapshotCache } from './page-snapshot.js'
import type { PageSnapshot } from './page-snapshot.js'
import { recoverSegmentHtml, SEGMENT_KINDS } from './segment-index.js'
import type { Segment, SegmentKind } from './segment-index.js'
import type {
  FetchedLink,
  StructuredContentSummary,
  WebFetchContentKind,
  WebFetchDiagnostics,
} from './types.js'

const DEFAULT_MAX_TEXT_BYTES = 4_000
const DEFAULT_SOFT_BODY_BYTES = 1_000_000
const MAX_PAYLOAD_SEGMENT_BYTES = 3_600
const MAX_NAVIGATION_TEXT_BYTES = 80
const DEFAULT_FIND_MATCHES = 5
const MAX_FIND_MATCHES = 10
const MAX_FIND_PREVIEW_BYTES = 160
const MAX_RECOVERY_HEADINGS = 20
const MAX_RECOVERY_OUTLINE = 12
const LARGE_SNAPSHOT_SEGMENT_THRESHOLD = 12
const MAX_AUTO_RETRY_ATTEMPT_MS = 2_000
const COMPACT_INDEX_CACHE = new WeakMap<PageSnapshot, CompactSearchIndex>()

export interface FetchPageToolOptions {
  readonly snapshotCache?: PageSnapshotCache
  readonly maxTextBytes?: number
  readonly softMaxBytes?: number
  readonly renderFallback?: FirecrawlFallback
}

export function createFetchPageTool(
  client: WebFetchClient,
  options: FetchPageToolOptions = {},
): ToolDefinition {
  const snapshotCache = options.snapshotCache ?? new PageSnapshotCache()
  const configuredMaxTextBytes =
    options.maxTextBytes === undefined
      ? undefined
      : normalizeLimit(options.maxTextBytes, DEFAULT_MAX_TEXT_BYTES)
  const defaultSoftMaxBytes = normalizeLimit(options.softMaxBytes, DEFAULT_SOFT_BODY_BYTES)

  return {
    name: 'fetch_page',
    description:
      'Fetch a web page as a bounded readable snapshot without keyword extraction. Use extract_content with snapshotId for keyword or range extraction.',
    readOnly: true,
    parallelSafe: true,
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The URL to fetch.' },
        maxBytes: {
          type: 'integer',
          minimum: 1,
          description:
            'Preferred response/projection budget in bytes; large pages may return a bounded partial snapshot within the transport hard cap.',
        },
        timeoutMs: { type: 'integer', minimum: 1, description: 'Request timeout in milliseconds.' },
        retainRawHtml: {
          type: 'boolean',
          description:
            'Persist the original raw content to the configured artifact store and return its reference.',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async execute(input, context) {
      const runState = context?.runState
      const profileBudget = resolveToolProfileBudget(runState?.budget.profile)
      const maxTextBytes = Math.min(
        configuredMaxTextBytes ?? profileBudget.maxFetchTextBytes,
        profileBudget.maxFetchTextBytes,
      )
      const fetchTimeoutMs = resolveFetchTimeout(
        input.timeoutMs,
        context?.timeoutMs,
        profileBudget.maxFetchTimeoutMs,
      )
      const url = String(input.url)
      if (runState !== undefined) {
        const remembered = getRememberedDeterministicFailure(runState, url)
        if (remembered !== undefined) {
          return webFetchFailureToolResult(remembered, remembered.actionHint)
        }
        const cooldown = getHostFetchCooldown(runState, url)
        if (cooldown !== undefined) {
          return hostCooldownToolResult(cooldown)
        }
        const claim = runState.claimFetch(url)
        if (claim.status === 'duplicate') {
          return createDuplicateToolResult(claim)
        }
        if (claim.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(claim)
        }
      }

      const maxRedirects = runState?.remainingRedirects()
      const softMaxBytes =
        typeof input.maxBytes === 'number' && Number.isFinite(input.maxBytes)
          ? Math.max(1, Math.floor(input.maxBytes))
          : defaultSoftMaxBytes

      let snapshot: PageSnapshot | undefined
      for (let attempt = 0; attempt < 2; attempt++) {
        const attemptStartedAt = performance.now()
        try {
          snapshot = await snapshotCache.getOrFetch(
            {
              url,
              maxBytes: softMaxBytes,
              allowPartial: true,
              timeoutMs: fetchTimeoutMs,
              ...(maxRedirects === undefined ? {} : { maxRedirects }),
            },
            (request) =>
              client.fetchPage({
                url: request.url,
                ...(request.maxBytes === undefined ? {} : { softMaxBytes: request.maxBytes }),
                allowPartial: true,
                timeoutMs: request.timeoutMs ?? fetchTimeoutMs,
                ...(request.maxRedirects === undefined
                  ? {}
                  : { maxRedirects: request.maxRedirects }),
              }),
          )
          break
        } catch (error) {
          if (
            runState !== undefined &&
            error instanceof WebFetchError &&
            error.code === 'too-many-redirects'
          ) {
            return createBudgetExhaustedToolResult({
              status: 'budget-exhausted',
              resource: 'maxRedirects',
              limit: runState.budget.limits.maxRedirects,
              used: runState.budget.limits.maxRedirects,
            })
          }
          if (error instanceof WebFetchError) {
            const attemptDurationMs = Math.max(0, performance.now() - attemptStartedAt)
            const classification = classifyWebFetchFailure(
              error.code,
              error.diagnostics?.statusCode,
            )
            if (
              attempt === 0 &&
              classification.retryable &&
              attemptDurationMs <= MAX_AUTO_RETRY_ATTEMPT_MS &&
              shouldAutoRetryFetch(runState, context?.signal)
            ) {
              continue
            }
            const failure: RememberedFetchFailure = {
              code: error.code,
              ...(error.diagnostics?.statusCode === undefined
                ? {}
                : { statusCode: error.diagnostics.statusCode }),
              ...classification,
            }
            if (classification.retryable) {
              runState?.releaseFetchClaim(url)
            }
            rememberDeterministicFailure(runState, url, failure)
            rememberTransientFetchFailure(runState, url, failure)
            return webFetchFailureToolResult(failure, error.message, error.diagnostics)
          }
          throw error
        }
      }
      if (snapshot === undefined) {
        throw new Error('fetch_page did not produce a snapshot')
      }

      runState?.recordFetchSnapshot(url, {
        snapshotId: snapshot.snapshotId,
        finalUrl: snapshot.finalUrl,
      })

      if (runState !== undefined) {
        const recorded = runState.recordRedirects(snapshot.redirects.length)
        if (recorded.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(recorded)
        }
      }

      const renderFallback = options.renderFallback
      let usedRenderFallback = false
      if (
        renderFallback !== undefined &&
        renderFallback.shouldAttempt({
          runState,
          url,
          pageQualityStatus: snapshot.pageQuality.status,
        })
      ) {
        try {
          const renderedPage = await renderFallback.scrape({
            runState,
            url,
            ...(context?.signal === undefined ? {} : { signal: context.signal }),
          })
          // Use a synthetic query marker: snapshot keys strip URL fragments, so a
          // fragment suffix would collide with the original shell snapshot.
          const renderedUrl = new URL(url)
          renderedUrl.searchParams.set('__render', 'firecrawl')
          const renderedSnapshot = await snapshotCache.getOrFetch(
            {
              url: renderedUrl.toString(),
              maxBytes: softMaxBytes,
              allowPartial: true,
              timeoutMs: fetchTimeoutMs,
            },
            async () => renderedPage,
          )
          if (renderedSnapshot.pageQuality.status === 'ok') {
            snapshot = renderedSnapshot
            usedRenderFallback = true
          }
        } catch {
          // Keep the original snapshot; the fallback must never fabricate success.
        }
      }

      const hardFailure = snapshot.diagnostics?.status === 'response-too-large'
      if (hardFailure) {
        const classification = classifyWebFetchFailure(
          'response-too-large',
          snapshot.diagnostics?.statusCode,
        )
        rememberDeterministicFailure(runState, url, {
          code: 'response-too-large',
          ...(snapshot.diagnostics?.statusCode === undefined
            ? {}
            : { statusCode: snapshot.diagnostics.statusCode }),
          ...classification,
        })
      }

      let rawHtmlArtifactRef: string | undefined
      const shouldRetainRawHtml =
        input.retainRawHtml === true ||
        (input.retainRawHtml !== false && context?.artifactStore !== undefined)
      if (shouldRetainRawHtml) {
        const retention = await retainRawHtml(snapshot, snapshotCache, context)
        if (typeof retention !== 'string') {
          return retention
        }
        rawHtmlArtifactRef = retention
      }
      let partialArtifactRef: string | undefined = hardFailure ? rawHtmlArtifactRef : undefined
      if (hardFailure && rawHtmlArtifactRef === undefined && context?.artifactStore !== undefined) {
        const partialContent = snapshotCache.getRawHtml(snapshot.snapshotId)
        if (partialContent !== undefined) {
          try {
            const artifact = await context.artifactStore.put(partialContent)
            partialArtifactRef = artifact.ref
          } catch {
            // Preserve the deterministic failure even if optional recovery storage fails.
          }
        }
      }

      const fullText = snapshot.text
      const boundedText = preferredBoundedText(snapshot, snapshotCache, maxTextBytes, fullText)
      const fetchRecall = createFetchRecall(snapshot)
      const extractRecall = createExtractRecall(snapshot)
      const projected = projectSegments(snapshot.segmentIndex.segments, profileBudget)
      const indexRecoveryRef = `snapshot:${snapshot.snapshotId}#index`
      const navigation = projectNavigation(snapshot.links, profileBudget)
      const artifactRefs = uniqueStrings([
        ...(snapshot.artifactRef === undefined ? [] : [snapshot.artifactRef]),
        ...(rawHtmlArtifactRef === undefined ? [] : [rawHtmlArtifactRef]),
        ...(partialArtifactRef === undefined ? [] : [partialArtifactRef]),
      ])
      const partial = snapshot.partial === true
      const built = buildBoundedFetchPayload({
        snapshot,
        boundedText,
        projected,
        navigation,
        indexRecoveryRef,
        partial,
        hardFailure,
        maxPayloadBytes: profileBudget.maxFetchPayloadBytes,
        ...(rawHtmlArtifactRef === undefined ? {} : { rawHtmlArtifactRef }),
        ...(partialArtifactRef === undefined ? {} : { partialArtifactRef }),
        ...(usedRenderFallback ? { renderFallback: 'firecrawl' as const } : {}),
      })
      const contentBytes = Buffer.byteLength(built.content, 'utf8')
      const segmentRefs = uniqueStrings([
        indexRecoveryRef,
        ...built.segments.map((segment) => segment.recoveryRef),
      ])

      return {
        content: built.content,
        rawResultBytes: contentBytes,
        providerContextBytes: contentBytes,
        estimatedTokens: estimateTextTokens(built.content),
        ...(hardFailure ? { isError: true, errorCode: 'execution-error' as const } : {}),
        truncated: built.truncated,
        terminationReason:
          hardFailure || built.truncated ? ('size-limit' as const) : ('completed' as const),
        artifactRefs,
        segmentRefs,
        diagnostics: {
          ...(snapshot.diagnostics ?? {}),
          ...(usedRenderFallback ? { renderFallback: 'firecrawl' as const } : {}),
          snapshotId: snapshot.snapshotId,
          ...(snapshot.contentDigest === undefined
            ? {}
            : { contentDigest: snapshot.contentDigest }),
          ...(snapshot.contentFingerprint === undefined
            ? {}
            : { contentFingerprint: snapshot.contentFingerprint }),
          ...(snapshot.artifactRef === undefined ? {} : { artifactRef: snapshot.artifactRef }),
          ...(snapshot.redirectHops === undefined ? {} : { redirectHops: snapshot.redirectHops }),
          ...(snapshot.responseMetadata === undefined
            ? {}
            : { responseMetadata: snapshot.responseMetadata }),
          pageQuality: snapshot.pageQuality,
          recall: fetchRecall,
          recalls: {
            fetch: fetchRecall,
            extract: extractRecall,
            context: built.contextRecall,
          },
          redirects: snapshot.redirects,
          ...(snapshot.contentLength === undefined
            ? {}
            : { contentLength: snapshot.contentLength }),
          ...(snapshot.contentType === undefined ? {} : { contentType: snapshot.contentType }),
        },
      }
    },
  }
}

function preferredBoundedText(
  snapshot: PageSnapshot,
  snapshotCache: PageSnapshotCache,
  maxTextBytes: number,
  fallbackText: string,
): { readonly text: string; readonly truncated: boolean } {
  const rawHtml = snapshotCache.getRawHtml(snapshot.snapshotId)
  if (rawHtml !== undefined) {
    const preferredKinds = new Set<SegmentKind>(['body', 'table', 'list', 'heading'])
    const parts = snapshot.segmentIndex.segments
      .filter((segment) => preferredKinds.has(segment.kind))
      .map((segment) => recoverSegmentHtml(rawHtml, segment))
      .map((html) => extractContentResult({ html }).text)
      .filter((text) => text.length > 0)
    if (parts.length > 0) {
      const preferred = parts.join(' ')
      const fitted = truncateUtf8(preferred, maxTextBytes)
      if (fitted.text.length > 0) {
        return { text: fitted.text, truncated: fitted.text.length < preferred.length }
      }
    }
  }
  return truncateUtf8(fallbackText, maxTextBytes)
}

interface ProjectedNavigation {
  readonly links: readonly FetchedLink[]
  readonly totalLinks: number
  readonly linksTruncated: boolean
}

interface BuildBoundedFetchPayloadInput {
  readonly snapshot: PageSnapshot
  readonly boundedText: { readonly text: string; readonly truncated: boolean }
  readonly projected: ProjectedSegments
  readonly navigation: ProjectedNavigation
  readonly indexRecoveryRef: string
  readonly partial: boolean
  readonly hardFailure: boolean
  readonly maxPayloadBytes: number
  readonly rawHtmlArtifactRef?: string
  readonly partialArtifactRef?: string
  readonly renderFallback?: 'firecrawl'
}

interface BuiltFetchPayload {
  readonly content: string
  readonly contextRecall: RecallObservation
  readonly segments: readonly Segment[]
  readonly truncated: boolean
}

function buildBoundedFetchPayload(input: BuildBoundedFetchPayloadInput): BuiltFetchPayload {
  const snapshot = input.snapshot
  let segments = [...input.projected.segments]
  let links = [...input.navigation.links]
  let includeTitle = snapshot.title !== undefined
  let includeDescription = snapshot.description !== undefined
  let includeSummary = snapshot.structuredSummary !== undefined
  let metadataTrimmed = false

  const fullTextBytes = Buffer.byteLength(snapshot.text, 'utf8')
  const maxTextBytes = Buffer.byteLength(input.boundedText.text, 'utf8')
  const initialTruncated =
    input.hardFailure || input.partial || snapshot.truncated === true || input.boundedText.truncated

  const payload = (
    text: string,
    textTruncated: boolean,
    truncated: boolean,
  ): Record<string, unknown> => {
    const segmentsTruncated =
      input.projected.segmentsTruncated || segments.length < input.projected.segments.length
    const linksTruncated =
      input.navigation.linksTruncated || links.length < input.navigation.links.length
    const responseMeta = createResponseMeta(snapshot)
    return {
      snapshotId: snapshot.snapshotId,
      finalUrl: snapshot.finalUrl,
      status: snapshot.status,
      contentKind: snapshot.contentKind,
      ...(input.renderFallback === undefined ? {} : { renderFallback: input.renderFallback }),
      ...(responseMeta === undefined ? {} : { responseMeta }),
      ...(snapshot.contentDigest === undefined ? {} : { contentDigest: snapshot.contentDigest }),
      ...(snapshot.contentFingerprint === undefined
        ? {}
        : { contentFingerprint: snapshot.contentFingerprint }),
      ...(includeTitle && snapshot.title !== undefined ? { title: snapshot.title } : {}),
      ...(includeDescription && snapshot.description !== undefined
        ? { description: snapshot.description }
        : {}),
      text,
      textTruncated,
      partial: input.partial,
      ...(snapshot.truncationReason === undefined
        ? {}
        : { truncationReason: snapshot.truncationReason }),
      ...(includeSummary && snapshot.structuredSummary !== undefined
        ? { structuredSummary: snapshot.structuredSummary }
        : {}),
      navigation: {
        links,
        totalLinks: input.navigation.totalLinks,
        ...(linksTruncated ? { linksTruncated: true } : {}),
      },
      segmentIndex: {
        recoveryRef: input.indexRecoveryRef,
        byKind: { ...snapshot.segmentIndex.byKind },
        returnedByKind: countSegmentsByKind(segments),
        totalSegments: input.projected.totalSegments,
        returnedSegments: segments.length,
        segmentsTruncated,
        segments,
      },
      ...(snapshot.artifactRef === undefined ? {} : { artifactRef: snapshot.artifactRef }),
      ...(input.rawHtmlArtifactRef === undefined
        ? {}
        : { rawHtmlArtifactRef: input.rawHtmlArtifactRef }),
      ...(input.partialArtifactRef === undefined
        ? {}
        : { partialArtifactRef: input.partialArtifactRef }),
      pageQuality: { status: snapshot.pageQuality.status },
      truncated,
      ...(input.hardFailure
        ? {
            error: {
              code: 'response-too-large',
              failureKind: snapshot.diagnostics?.failureKind ?? 'deterministic',
              retryable: snapshot.diagnostics?.retryable ?? false,
              ...(snapshot.diagnostics?.actionHint === undefined
                ? {}
                : { actionHint: snapshot.diagnostics.actionHint }),
            },
          }
        : {}),
    }
  }

  let base = payload('', true, true)
  let baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  const metadataTarget = Math.max(0, input.maxPayloadBytes - maxTextBytes)

  while (segments.length > 0 && baseBytes > metadataTarget) {
    segments = segments.slice(0, -1)
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }
  while (links.length > 0 && baseBytes > metadataTarget) {
    links = links.slice(0, -1)
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }
  if (baseBytes > metadataTarget && includeDescription) {
    includeDescription = false
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }
  if (baseBytes > metadataTarget && includeSummary) {
    includeSummary = false
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }
  if (baseBytes > metadataTarget && includeTitle) {
    includeTitle = false
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }
  while (
    baseBytes > input.maxPayloadBytes &&
    (includeTitle || includeSummary || includeDescription)
  ) {
    if (includeSummary) includeSummary = false
    else if (includeDescription) includeDescription = false
    else includeTitle = false
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }
  while (baseBytes > input.maxPayloadBytes && (segments.length > 0 || links.length > 0)) {
    if (segments.length > 0) segments = segments.slice(0, -1)
    else links = links.slice(0, -1)
    metadataTrimmed = true
    base = payload('', true, true)
    baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8')
  }

  const buildAt = (
    text: string,
  ): {
    readonly content: string
    readonly bytes: number
    readonly text: string
    readonly truncated: boolean
  } => {
    const textTruncated = input.boundedText.truncated || text.length < input.boundedText.text.length
    const truncated =
      initialTruncated ||
      metadataTrimmed ||
      textTruncated ||
      segments.length < input.projected.segments.length ||
      links.length < input.navigation.links.length
    const content = JSON.stringify(payload(text, textTruncated, truncated))
    return {
      content,
      bytes: Buffer.byteLength(content, 'utf8'),
      text,
      truncated,
    }
  }

  let fitted = buildAt('')
  if (fitted.bytes > input.maxPayloadBytes) {
    return {
      content: truncateUtf8(fitted.content, input.maxPayloadBytes).text,
      contextRecall: createRecallObservation({
        stage: 'context',
        discoveredCount: fullTextBytes,
        retainedCount: 0,
        ...(fullTextBytes > 0 ? { droppedReasons: { 'content-budget': fullTextBytes } } : {}),
      }),
      segments,
      truncated: true,
    }
  }

  let low = 0
  let high = maxTextBytes
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = buildAt(truncateUtf8(input.boundedText.text, mid).text)
    if (candidate.bytes <= input.maxPayloadBytes) {
      fitted = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  const retainedTextBytes = Buffer.byteLength(fitted.text, 'utf8')
  return {
    content: fitted.content,
    contextRecall: createRecallObservation({
      stage: 'context',
      discoveredCount: fullTextBytes,
      retainedCount: retainedTextBytes,
      ...(fullTextBytes > retainedTextBytes
        ? { droppedReasons: { 'content-budget': fullTextBytes - retainedTextBytes } }
        : {}),
    }),
    segments,
    truncated: fitted.truncated,
  }
}

function createResponseMeta(snapshot: PageSnapshot): Record<string, unknown> | undefined {
  const metadata = snapshot.responseMetadata
  const redirects = snapshot.redirectHops
  if (metadata === undefined && (redirects === undefined || redirects.length === 0)) {
    return undefined
  }
  const responseMeta: Record<string, unknown> = { ...(metadata ?? {}) }
  if (redirects !== undefined && redirects.length > 0) {
    responseMeta.redirects = redirects
  }
  return Object.keys(responseMeta).length === 0 ? undefined : responseMeta
}

function countSegmentsByKind(segments: readonly Segment[]): Record<SegmentKind, number> {
  const counts = emptySegmentKindCounts()
  for (const segment of segments) {
    counts[segment.kind] += 1
  }
  return counts
}

function resolveFetchTimeout(
  inputTimeoutMs: unknown,
  contextTimeoutMs: number | undefined,
  profileTimeoutMs: number,
): number {
  const candidates: number[] = []
  if (typeof inputTimeoutMs === 'number' && Number.isFinite(inputTimeoutMs) && inputTimeoutMs > 0) {
    candidates.push(Math.floor(inputTimeoutMs))
  }
  if (contextTimeoutMs !== undefined && Number.isFinite(contextTimeoutMs) && contextTimeoutMs > 0) {
    candidates.push(Math.floor(contextTimeoutMs))
  }
  if (Number.isFinite(profileTimeoutMs) && profileTimeoutMs > 0) {
    candidates.push(Math.floor(profileTimeoutMs))
  }
  return candidates.length === 0 ? 10_000 : Math.min(...candidates)
}

function shouldAutoRetryFetch(
  runState: ToolExecutionContext['runState'],
  signal: AbortSignal | undefined,
): boolean {
  if (runState === undefined || signal?.aborted === true) {
    return false
  }
  return runState.remainingWallTimeMs() > 5_000
}

export function createParseLinksTool(snapshotCache?: PageSnapshotCache): ToolDefinition {
  return {
    name: 'parse_links',
    description:
      'Parse links from an HTML document or a stored fetch_page snapshot and optionally resolve them against a base URL.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'The HTML document to parse.' },
        snapshotId: {
          type: 'string',
          description: 'A fetch_page snapshot identifier to read without downloading again.',
        },
        baseUrl: { type: 'string', description: 'Optional base URL for resolving relative links.' },
      },
      additionalProperties: false,
    },
    execute(input) {
      const snapshotInput = resolveHtmlInput(input, snapshotCache, 'parse_links')
      if ('content' in snapshotInput) {
        return snapshotInput
      }
      if (snapshotInput.contentKind !== undefined && snapshotInput.contentKind !== 'html') {
        return {
          content: '[]',
          ...(snapshotInput.snapshotId === undefined
            ? {}
            : {
                diagnostics: {
                  snapshotId: snapshotInput.snapshotId,
                  contentKind: snapshotInput.contentKind,
                },
              }),
        }
      }
      const links = parseLinks({
        html: snapshotInput.html,
        ...(typeof input.baseUrl === 'string'
          ? { baseUrl: input.baseUrl }
          : snapshotInput.baseUrl === undefined
            ? {}
            : { baseUrl: snapshotInput.baseUrl }),
      })
      return {
        content: JSON.stringify(links),
        ...(snapshotInput.snapshotId === undefined
          ? {}
          : { diagnostics: { snapshotId: snapshotInput.snapshotId } }),
      }
    },
  }
}

export function createExtractContentTool(snapshotCache?: PageSnapshotCache): ToolDefinition {
  return {
    name: 'extract_content',
    description: 'Extract HTML, snapshot, or .artifacts content.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'HTML.' },
        snapshotId: {
          type: 'string',
          description: 'Snapshot ID.',
        },
        artifactRef: {
          type: 'string',
          description: 'Readable .artifacts ref.',
        },
        contentKind: {
          type: 'string',
          enum: ['html', 'json', 'xml', 'text', 'csv'],
          description: 'For artifactRef.',
        },
        selector: { type: 'string', description: 'CSS selector.' },
        heading: { type: 'string', description: 'Heading text.' },
        anchor: { type: 'string', description: 'Element id.' },
        jsonPath: {
          type: 'string',
          description: 'JSON path: $, .key, [i].',
        },
        xmlPath: {
          type: 'string',
          description: 'XML path: /a/b[i].',
        },
        lineStart: {
          type: 'integer',
          minimum: 1,
          description: 'Line start.',
        },
        lineEnd: {
          type: 'integer',
          minimum: 1,
          description: 'Line end.',
        },
        byteStart: { type: 'integer', minimum: 0, description: 'Byte start.' },
        byteEnd: {
          type: 'integer',
          minimum: 0,
          description: 'Byte end.',
        },
        keyword: {
          type: 'string',
          description: 'Text keyword.',
        },
        contextLines: {
          type: 'integer',
          minimum: 0,
          description: 'Keyword context.',
        },
        includeHeader: {
          type: 'boolean',
          description: 'CSV header.',
        },
        itemStart: { type: 'integer', minimum: 0, description: 'Item start.' },
        itemEnd: {
          type: 'integer',
          minimum: 0,
          description: 'Item end.',
        },
        fields: {
          type: 'array',
          items: { type: 'string' },
          description: 'JSON fields.',
        },
        embeddedJson: {
          type: 'string',
          enum: ['json-ld', 'next-data'],
          description: 'Embedded JSON.',
        },
        find: { type: 'string', description: 'Find normalized text.' },
        maxMatches: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_FIND_MATCHES,
          description: 'Match cap (5).',
        },
        maxBytes: { type: 'integer', minimum: 1, description: 'Output byte cap.' },
      },
      additionalProperties: false,
    },
    async execute(input, context) {
      const resolved = await resolveExtractInput(input, snapshotCache, context)
      if ('content' in resolved) {
        return resolved
      }
      const selector = typeof input.selector === 'string' ? input.selector : undefined
      const heading = typeof input.heading === 'string' ? input.heading : undefined
      const anchor = typeof input.anchor === 'string' ? input.anchor : undefined
      const jsonPath = typeof input.jsonPath === 'string' ? input.jsonPath : undefined
      const xmlPath = typeof input.xmlPath === 'string' ? input.xmlPath : undefined
      const lineStart = typeof input.lineStart === 'number' ? input.lineStart : undefined
      const lineEnd = typeof input.lineEnd === 'number' ? input.lineEnd : undefined
      const byteStart = typeof input.byteStart === 'number' ? input.byteStart : undefined
      const byteEnd = typeof input.byteEnd === 'number' ? input.byteEnd : undefined
      const keyword = typeof input.keyword === 'string' ? input.keyword : undefined
      const contextLines = typeof input.contextLines === 'number' ? input.contextLines : undefined
      const includeHeader =
        typeof input.includeHeader === 'boolean' ? input.includeHeader : undefined
      const itemStart = typeof input.itemStart === 'number' ? input.itemStart : undefined
      const itemEnd = typeof input.itemEnd === 'number' ? input.itemEnd : undefined
      const fields = input.fields as readonly string[] | undefined
      const embeddedJson: EmbeddedJsonKind | undefined =
        input.embeddedJson === 'json-ld' || input.embeddedJson === 'next-data'
          ? input.embeddedJson
          : undefined
      const find = typeof input.find === 'string' ? input.find.trim() : undefined
      const maxMatches = resolveFindMaxMatches(input.maxMatches)
      if (input.find !== undefined && (find === undefined || find.length === 0)) {
        return structuredExtractionError(
          { matched: false, reason: 'invalid-range', query: input.find },
          'invalid-input',
          {
            ...(resolved.snapshotId === undefined ? {} : { snapshotId: resolved.snapshotId }),
            ...(resolved.artifactRef === undefined ? {} : { artifactRef: resolved.artifactRef }),
          },
        )
      }
      if (input.maxMatches !== undefined && maxMatches === undefined) {
        return structuredExtractionError(
          { matched: false, reason: 'invalid-range', maxMatches: input.maxMatches },
          'invalid-input',
          {
            ...(resolved.snapshotId === undefined ? {} : { snapshotId: resolved.snapshotId }),
            ...(resolved.artifactRef === undefined ? {} : { artifactRef: resolved.artifactRef }),
          },
        )
      }
      const baseDiagnostics = {
        ...(resolved.snapshotId === undefined ? {} : { snapshotId: resolved.snapshotId }),
        ...(resolved.artifactRef === undefined ? {} : { artifactRef: resolved.artifactRef }),
        ...(resolved.contentKind === undefined ? {} : { contentKind: resolved.contentKind }),
      }
      const hasHtmlTarget = selector !== undefined || heading !== undefined || anchor !== undefined
      const hasHtmlRangeTarget =
        lineStart !== undefined ||
        lineEnd !== undefined ||
        byteStart !== undefined ||
        byteEnd !== undefined ||
        keyword !== undefined
      const hasUnsupportedHtmlStructuredTarget =
        jsonPath !== undefined ||
        xmlPath !== undefined ||
        itemStart !== undefined ||
        itemEnd !== undefined ||
        fields !== undefined
      const hasStructuredTarget = hasHtmlRangeTarget || hasUnsupportedHtmlStructuredTarget
      const hasNonFindTarget = hasHtmlTarget || hasStructuredTarget || embeddedJson !== undefined

      if (find !== undefined && hasNonFindTarget) {
        return structuredExtractionError(
          {
            matched: false,
            reason: 'conflicting-extraction-selectors',
            contentKind: resolved.contentKind ?? 'html',
            query: find,
          },
          'invalid-input',
          baseDiagnostics,
        )
      }

      if (context?.runState !== undefined) {
        const claim = context.runState.claimExtract(createExtractQueryKey(input, resolved))
        if (claim.status === 'duplicate') {
          return createDuplicateToolResult(claim)
        }
        if (claim.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(claim)
        }
        const profileBudget = resolveToolProfileBudget(context.runState.budget.profile)
        const attempt = context.runState.claimExtractAttempt(extractSourceIdentity(resolved), {
          maxCalls: profileBudget.maxExtractCalls,
          maxCallsPerSnapshot: profileBudget.maxExtractCallsPerSnapshot,
        })
        if (attempt.status === 'budget-exhausted') {
          return extractBudgetExhaustedFallback(
            attempt,
            resolved,
            snapshotCache,
            profileBudget.maxExtractBytes,
            baseDiagnostics,
          )
        }
      }

      if (find !== undefined) {
        const profileBudget = resolveToolProfileBudget(context?.runState?.budget.profile)
        const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxExtractBytes)
        if (maxBytes === undefined) {
          return structuredExtractionError(
            {
              matched: false,
              reason: 'invalid-range',
              contentKind: resolved.contentKind ?? 'html',
            },
            'invalid-input',
            baseDiagnostics,
          )
        }
        return findSnapshotMatches(
          resolved,
          find,
          maxMatches ?? DEFAULT_FIND_MATCHES,
          maxBytes,
          snapshotCache,
          baseDiagnostics,
        )
      }

      if (embeddedJson !== undefined) {
        if (resolved.contentKind !== undefined && resolved.contentKind !== 'html') {
          return structuredExtractionError(
            {
              matched: false,
              reason: 'embedded-json-not-supported',
              contentKind: resolved.contentKind,
            },
            'invalid-input',
            baseDiagnostics,
          )
        }
        if (hasHtmlTarget || hasHtmlRangeTarget || xmlPath !== undefined) {
          return structuredExtractionError(
            {
              matched: false,
              reason: 'conflicting-extraction-selectors',
              contentKind: 'html',
            },
            'invalid-input',
            baseDiagnostics,
          )
        }
        const profileBudget = resolveToolProfileBudget(context?.runState?.budget.profile)
        const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxExtractBytes)
        if (maxBytes === undefined) {
          return structuredExtractionError(
            { matched: false, reason: 'invalid-range', contentKind: 'json' },
            'invalid-input',
            baseDiagnostics,
          )
        }
        const rawHtml = resolved.rawContent ?? resolved.html
        const embedded = extractEmbeddedJsonBlocks(rawHtml, embeddedJson)
        if (embedded.reason !== undefined) {
          return structuredExtractionError(
            {
              matched: false,
              reason: embedded.reason,
              contentKind: 'json',
              embeddedJson,
            },
            embedded.reason === 'invalid-embedded-json' ? 'invalid-input' : 'not-found',
            baseDiagnostics,
          )
        }
        const rootValue = embedded.blocks.length === 1 ? embedded.blocks[0] : embedded.blocks
        const rawContent = JSON.stringify(rootValue) ?? ''
        const recoveryPrefix =
          resolved.snapshotId !== undefined
            ? `snapshot:${resolved.snapshotId}#embedded=${embeddedJson}`
            : resolved.artifactRef === undefined
              ? undefined
              : `artifact:${encodeURIComponent(resolved.artifactRef)}#embedded=${embeddedJson}`
        const extracted = extractStructuredRangeWithinBudget(
          {
            rawContent,
            contentKind: 'json',
            snapshotId: resolved.snapshotId ?? resolved.artifactRef ?? 'embedded',
            ...(recoveryPrefix === undefined ? {} : { recoveryPrefix }),
            ...(jsonPath === undefined ? {} : { jsonPath }),
            ...(itemStart === undefined ? {} : { itemStart }),
            ...(itemEnd === undefined ? {} : { itemEnd }),
            ...(fields === undefined ? {} : { fields }),
            maxBytes,
          },
          maxBytes,
        )
        return buildStructuredExtractionToolResult(extracted, maxBytes, {
          ...baseDiagnostics,
          embeddedJson,
          embeddedJsonBlockCount: embedded.blocks.length,
        })
      }

      if (resolved.contentKind !== undefined && resolved.contentKind !== 'html') {
        if (hasHtmlTarget && hasStructuredTarget) {
          return structuredExtractionError(
            {
              matched: false,
              reason: 'conflicting-extraction-selectors',
              contentKind: resolved.contentKind,
            },
            'invalid-input',
            baseDiagnostics,
          )
        }
        if (hasHtmlTarget) {
          return structuredExtractionError(
            {
              matched: false,
              reason: 'structured-content-not-html',
              contentKind: resolved.contentKind,
              ...(selector === undefined ? {} : { selector }),
              ...(heading === undefined ? {} : { heading }),
              ...(anchor === undefined ? {} : { anchor }),
            },
            'invalid-input',
            baseDiagnostics,
          )
        }
        if (!hasStructuredTarget) {
          const text = resolved.structuredText ?? ''
          if (text.trim().length === 0) {
            return structuredExtractionError(
              {
                matched: false,
                reason: 'empty-extraction',
                contentKind: resolved.contentKind,
              },
              'not-found',
              baseDiagnostics,
            )
          }
          const profileBudget = resolveToolProfileBudget(context?.runState?.budget.profile)
          const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxExtractBytes)
          if (maxBytes === undefined) {
            return structuredExtractionError(
              { matched: false, reason: 'invalid-range', contentKind: resolved.contentKind },
              'invalid-input',
              baseDiagnostics,
            )
          }
          const fitted = truncateUtf8(text, maxBytes)
          return {
            content: fitted.text,
            ...(fitted.truncated
              ? { truncated: true, terminationReason: 'size-limit' as const }
              : {}),
            diagnostics: {
              ...baseDiagnostics,
              matched: true,
              contentKind: resolved.contentKind,
              ...(resolved.structuredSummary === undefined
                ? {}
                : { structuredSummary: resolved.structuredSummary }),
              truncated: fitted.truncated,
            },
          }
        }

        const profileBudget = resolveToolProfileBudget(context?.runState?.budget.profile)
        const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxExtractBytes)
        if (maxBytes === undefined) {
          return structuredExtractionError(
            { matched: false, reason: 'invalid-range', contentKind: resolved.contentKind },
            'invalid-input',
            baseDiagnostics,
          )
        }
        const rawContent = resolved.rawContent ?? resolved.structuredText ?? ''
        const recoveryPrefix =
          resolved.snapshotId !== undefined
            ? `snapshot:${resolved.snapshotId}`
            : resolved.artifactRef === undefined
              ? undefined
              : `artifact:${encodeURIComponent(resolved.artifactRef)}`
        const extracted = enrichStructuredExtractionFailure(
          extractStructuredRangeWithinBudget(
            {
              rawContent,
              contentKind: resolved.contentKind,
              snapshotId: resolved.snapshotId ?? resolved.artifactRef ?? 'unknown',
              ...(recoveryPrefix === undefined ? {} : { recoveryPrefix }),
              ...(jsonPath === undefined ? {} : { jsonPath }),
              ...(xmlPath === undefined ? {} : { xmlPath }),
              ...(lineStart === undefined ? {} : { lineStart }),
              ...(lineEnd === undefined ? {} : { lineEnd }),
              ...(byteStart === undefined ? {} : { byteStart }),
              ...(byteEnd === undefined ? {} : { byteEnd }),
              ...(keyword === undefined ? {} : { keyword }),
              ...(contextLines === undefined ? {} : { contextLines }),
              ...(includeHeader === undefined ? {} : { includeHeader }),
              ...(itemStart === undefined ? {} : { itemStart }),
              ...(itemEnd === undefined ? {} : { itemEnd }),
              ...(fields === undefined ? {} : { fields }),
              maxBytes,
            },
            maxBytes,
          ),
          resolved,
          snapshotCache,
        )
        if (!extracted.matched && extracted.reason === 'keyword-no-match') {
          return buildAutomaticExtractionFallback(
            resolved,
            snapshotCache,
            maxBytes,
            baseDiagnostics,
            keyword,
          )
        }
        return buildStructuredExtractionToolResult(extracted, maxBytes, baseDiagnostics)
      }

      if (hasHtmlTarget && hasStructuredTarget) {
        return structuredExtractionError(
          {
            matched: false,
            reason: 'conflicting-extraction-selectors',
            contentKind: 'html',
          },
          'invalid-input',
          baseDiagnostics,
        )
      }

      if (hasUnsupportedHtmlStructuredTarget) {
        return structuredExtractionError(
          {
            matched: false,
            reason: 'structured-target-not-supported',
            contentKind: 'html',
          },
          'invalid-input',
          baseDiagnostics,
        )
      }

      if (hasHtmlRangeTarget) {
        const profileBudget = resolveToolProfileBudget(context?.runState?.budget.profile)
        const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxExtractBytes)
        if (maxBytes === undefined) {
          return structuredExtractionError(
            { matched: false, reason: 'invalid-range', contentKind: 'html' },
            'invalid-input',
            baseDiagnostics,
          )
        }
        const recoveryPrefix =
          resolved.snapshotId !== undefined
            ? `snapshot:${resolved.snapshotId}`
            : resolved.artifactRef === undefined
              ? undefined
              : `artifact:${encodeURIComponent(resolved.artifactRef)}`
        const extracted = enrichStructuredExtractionFailure(
          extractStructuredRangeWithinBudget(
            {
              rawContent: resolved.structuredText ?? '',
              contentKind: 'html',
              snapshotId: resolved.snapshotId ?? resolved.artifactRef ?? 'inline',
              ...(recoveryPrefix === undefined ? {} : { recoveryPrefix }),
              ...(lineStart === undefined ? {} : { lineStart }),
              ...(lineEnd === undefined ? {} : { lineEnd }),
              ...(byteStart === undefined ? {} : { byteStart }),
              ...(byteEnd === undefined ? {} : { byteEnd }),
              ...(keyword === undefined ? {} : { keyword }),
              ...(contextLines === undefined ? {} : { contextLines }),
              maxBytes,
            },
            maxBytes,
          ),
          resolved,
          snapshotCache,
        )
        if (!extracted.matched && extracted.reason === 'keyword-no-match') {
          return buildAutomaticExtractionFallback(
            resolved,
            snapshotCache,
            maxBytes,
            baseDiagnostics,
            keyword,
          )
        }
        return buildStructuredExtractionToolResult(extracted, maxBytes, baseDiagnostics)
      }

      const result = extractContentResult({
        html: resolved.html,
        ...(selector === undefined ? {} : { selector }),
        ...(heading === undefined ? {} : { heading }),
        ...(anchor === undefined ? {} : { anchor }),
      })
      if (!result.matched) {
        const recovery = buildRecoveryHints(
          resolved,
          snapshotCache,
          resolved.structuredText ?? resolved.rawContent ?? '',
          resolved.contentKind ?? 'html',
        )
        return structuredExtractionError(
          {
            matched: false,
            ...(result.reason === undefined ? {} : { reason: result.reason }),
            ...(selector === undefined ? {} : { selector }),
            ...(heading === undefined ? {} : { heading }),
            ...(anchor === undefined ? {} : { anchor }),
            ...(result.availableHeadings === undefined
              ? {}
              : { availableHeadings: result.availableHeadings }),
            ...(result.availableAnchors === undefined
              ? {}
              : { availableAnchors: result.availableAnchors }),
            ...(recovery.outline.length === 0 ? {} : { outline: recovery.outline }),
            ...(recovery.ranges.length === 0 ? {} : { ranges: recovery.ranges }),
            ...(resolved.snapshotId === undefined
              ? {}
              : { recoveryRef: `snapshot:${resolved.snapshotId}#index` }),
            actionHint: selectorFailureActionHint(recovery.prefersOutline),
          },
          result.reason === 'invalid-selector' ? 'invalid-input' : 'not-found',
          baseDiagnostics,
        )
      }
      return {
        content: result.text,
        diagnostics: {
          ...baseDiagnostics,
          matched: true,
          ...(selector === undefined ? {} : { selector }),
          ...(heading === undefined ? {} : { heading }),
          ...(anchor === undefined ? {} : { anchor }),
        },
      }
    },
  }
}

interface SnapshotFindMatch {
  readonly preview: string
  readonly range: {
    readonly unit: 'bytes'
    readonly start: number
    readonly end: number
    readonly total: number
    readonly adjusted: false
  }
  readonly recoveryRef: string
  readonly heading?: string
}

interface HeadingSpan {
  readonly start: number
  readonly end: number
  readonly text: string
}

function findSnapshotMatches(
  resolved: ResolvedSnapshotInput,
  query: string,
  maxMatches: number,
  maxBytes: number,
  snapshotCache: PageSnapshotCache | undefined,
  baseDiagnostics: Record<string, unknown>,
): ToolResult {
  const contentKind = resolved.contentKind ?? 'html'
  const text =
    resolved.structuredText ??
    (contentKind === 'html' ? extractVisibleHtmlText(resolved.html) : (resolved.rawContent ?? ''))
  if (text.trim().length === 0) {
    return structuredExtractionError(
      { matched: false, reason: 'empty-extraction', contentKind, query },
      'not-found',
      baseDiagnostics,
    )
  }

  const snapshot =
    resolved.snapshotId === undefined ? undefined : snapshotCache?.get(resolved.snapshotId)
  const compactIndex = compactIndexForSnapshot(snapshot, text)
  const occurrences = findTextOccurrences(text, query, maxMatches + 1, compactIndex)
  if (occurrences.length === 0) {
    const recovery = buildRecoveryHints(resolved, snapshotCache, text, contentKind, snapshot)
    return structuredExtractionError(
      {
        matched: false,
        reason: 'find-no-match',
        contentKind,
        query,
        ...(recovery.headings.length === 0 ? {} : { availableHeadings: recovery.headings }),
        ...(recovery.outline.length === 0 ? {} : { outline: recovery.outline }),
        ...(recovery.ranges.length === 0 ? {} : { ranges: recovery.ranges }),
        ...(snapshot === undefined ? {} : { recoveryRef: `snapshot:${snapshot.snapshotId}#index` }),
        actionHint: findFailureActionHint(recovery.prefersOutline),
      },
      'not-found',
      baseDiagnostics,
    )
  }

  const totalBytes = Buffer.byteLength(text, 'utf8')
  const recoveryPrefix = extractRecoveryPrefix(resolved)
  const headingSpans =
    contentKind === 'html'
      ? buildHeadingSpans(text, resolved.snapshotId, snapshotCache, compactIndex)
      : []
  const candidates: SnapshotFindMatch[] = occurrences.slice(0, maxMatches).map((occurrence) => {
    const startByte = Buffer.byteLength(text.slice(0, occurrence.index), 'utf8')
    const endByte = Math.min(
      totalBytes,
      startByte +
        Buffer.byteLength(
          text.slice(occurrence.index, occurrence.index + occurrence.length),
          'utf8',
        ),
    )
    const heading = headingForOccurrence(headingSpans, occurrence)
    return {
      preview: buildFindPreview(text, occurrence.index, occurrence.length),
      range: { unit: 'bytes', start: startByte, end: endByte, total: totalBytes, adjusted: false },
      recoveryRef: `${recoveryPrefix}#bytes=${startByte}-${endByte}`,
      ...(heading === undefined ? {} : { heading }),
    }
  })

  const outputQuery = truncateUtf8(query, MAX_FIND_PREVIEW_BYTES).text
  const hasMoreMatches = occurrences.length > maxMatches
  const selected: SnapshotFindMatch[] = []
  let sizeLimited = false
  for (const candidate of candidates) {
    const next = [...selected, candidate]
    const nextContent = JSON.stringify({
      matched: true,
      contentKind,
      query: outputQuery,
      matches: next,
      truncated: hasMoreMatches,
    })
    if (Buffer.byteLength(nextContent, 'utf8') > maxBytes) {
      sizeLimited = true
      break
    }
    selected.push(candidate)
  }

  const truncated = hasMoreMatches || sizeLimited
  const envelope = {
    matched: true,
    contentKind,
    query: outputQuery,
    matches: selected,
    truncated,
  }
  let content = JSON.stringify(envelope)
  if (Buffer.byteLength(content, 'utf8') > maxBytes) {
    content = truncateUtf8(content, maxBytes).text
  }
  return {
    content,
    ...(truncated ? { truncated: true, terminationReason: 'size-limit' as const } : {}),
    diagnostics: {
      ...baseDiagnostics,
      matched: true,
      contentKind,
      query: outputQuery,
      returnedMatches: selected.length,
      truncated,
    },
  }
}

function buildHeadingSpans(
  text: string,
  snapshotId: string | undefined,
  snapshotCache: PageSnapshotCache | undefined,
  compactIndex?: CompactSearchIndex,
): readonly HeadingSpan[] {
  const snapshot = snapshotId === undefined ? undefined : snapshotCache?.get(snapshotId)
  if (snapshot === undefined) {
    return []
  }
  return snapshot.segmentIndex.segments.flatMap((segment) => {
    if (segment.kind !== 'heading' || segment.preview === undefined) {
      return []
    }
    const occurrence = findTextOccurrences(text, segment.preview, 1, compactIndex)[0]
    if (occurrence === undefined) {
      return []
    }
    return [
      {
        start: occurrence.index,
        end: occurrence.index + occurrence.length,
        text: segment.preview,
      },
    ]
  })
}

function headingForOccurrence(
  spans: readonly HeadingSpan[],
  occurrence: { readonly index: number; readonly length: number },
): string | undefined {
  const end = occurrence.index + occurrence.length
  return spans.find((span) => occurrence.index < span.end && end > span.start)?.text
}

function buildFindPreview(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 36)
  const end = Math.min(text.length, index + length + 96)
  const preview = text.slice(start, end).replace(/\s+/gu, ' ').trim()
  return truncateUtf8(preview, MAX_FIND_PREVIEW_BYTES).text
}

function resolveFindMaxMatches(value: unknown): number | undefined {
  if (value === undefined) {
    return DEFAULT_FIND_MATCHES
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return undefined
  }
  return Math.min(value, MAX_FIND_MATCHES)
}

function createExtractQueryKey(
  input: Record<string, unknown>,
  resolved: ResolvedSnapshotInput,
): string {
  const entries = Object.entries(input)
    .filter(([key, value]) => key !== 'html' && value !== undefined)
    .map(([key, value]) => [
      key,
      key === 'find' && typeof value === 'string'
        ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
        : value,
    ])
    .sort(([left], [right]) => String(left).localeCompare(String(right)))
  return `${extractSourceIdentity(resolved)}|${JSON.stringify(entries)}`
}

function extractSourceIdentity(resolved: ResolvedSnapshotInput): string {
  if (resolved.snapshotId !== undefined) {
    return `snapshot:${resolved.snapshotId}`
  }
  if (resolved.artifactRef !== undefined) {
    return `artifact:${encodeURIComponent(resolved.artifactRef)}`
  }
  const content = resolved.rawContent ?? resolved.html
  const digest = createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 16)
  return `inline:${digest}`
}

function extractRecoveryPrefix(resolved: ResolvedSnapshotInput): string {
  if (resolved.snapshotId !== undefined) {
    return `snapshot:${resolved.snapshotId}`
  }
  if (resolved.artifactRef !== undefined) {
    return `artifact:${encodeURIComponent(resolved.artifactRef)}`
  }
  return extractSourceIdentity(resolved)
}

function createFetchRecall(snapshot: PageSnapshot): RecallObservation {
  const retained = snapshot.pageQuality.status === 'ok'
  return createRecallObservation({
    stage: 'fetch',
    discoveredCount: 1,
    retainedCount: retained ? 1 : 0,
    ...(retained ? {} : { droppedReasons: { [snapshot.pageQuality.status]: 1 } }),
  })
}

function createExtractRecall(snapshot: PageSnapshot): RecallObservation {
  if (snapshot.contentKind !== 'html') {
    const retained = snapshot.text.trim().length > 0
    return createRecallObservation({
      stage: 'extract',
      discoveredCount: retained ? 1 : 0,
      retainedCount: retained ? 1 : 0,
      ...(retained ? {} : { droppedReasons: { 'empty-extraction': 1 } }),
    })
  }
  const indexedSegments = snapshot.segmentIndex.segments.length
  return createRecallObservation({
    stage: 'extract',
    discoveredCount: indexedSegments,
    retainedCount: indexedSegments,
  })
}

async function retainRawHtml(
  snapshot: PageSnapshot,
  snapshotCache: PageSnapshotCache,
  context: ToolExecutionContext | undefined,
): Promise<string | ToolResult> {
  if (context?.artifactStore === undefined) {
    return toolError('retainRawHtml requires a configured artifact store', 'artifact-error')
  }
  const rawHtml = snapshotCache.getRawHtml(snapshot.snapshotId)
  if (rawHtml === undefined) {
    return toolError(
      `raw HTML is no longer available for snapshot ${snapshot.snapshotId}`,
      'not-found',
    )
  }
  try {
    const artifact = await context.artifactStore.put(rawHtml)
    return artifact.ref
  } catch (error) {
    return toolError(
      `failed to retain raw HTML: ${error instanceof Error ? error.message : String(error)}`,
      'artifact-error',
    )
  }
}

interface ResolvedSnapshotInput {
  readonly html: string
  readonly rawContent?: string
  readonly snapshotId?: string
  readonly artifactRef?: string
  readonly baseUrl?: string
  readonly contentKind?: WebFetchContentKind
  readonly structuredText?: string
  readonly structuredSummary?: StructuredContentSummary
}

async function resolveExtractInput(
  input: Record<string, unknown>,
  snapshotCache: PageSnapshotCache | undefined,
  context: ToolExecutionContext | undefined,
): Promise<ResolvedSnapshotInput | ToolResult> {
  if (typeof input.snapshotId === 'string') {
    const snapshot = snapshotCache?.get(input.snapshotId)
    const rawContent = snapshotCache?.getRawContent(input.snapshotId)
    if (snapshot !== undefined && rawContent !== undefined) {
      return {
        html: snapshot.contentKind === 'html' ? rawContent : '',
        rawContent,
        snapshotId: snapshot.snapshotId,
        baseUrl: snapshot.finalUrl,
        contentKind: snapshot.contentKind,
        structuredText: snapshot.text,
        ...(snapshot.structuredSummary === undefined
          ? {}
          : { structuredSummary: snapshot.structuredSummary }),
      }
    }
    if (typeof input.artifactRef !== 'string') {
      return toolError(`extract_content could not find snapshot: ${input.snapshotId}`, 'not-found')
    }
  }

  if (typeof input.artifactRef === 'string') {
    const contentKind = parseWebFetchContentKind(input.contentKind)
    if (isContentFingerprint(input.artifactRef)) {
      return structuredExtractionError(
        {
          matched: false,
          reason: 'invalid-artifact-ref',
          ...(contentKind === undefined ? {} : { contentKind }),
          artifactRef: input.artifactRef,
          actionHint:
            'Use snapshotId from fetch_page for readable extraction; contentFingerprint and contentDigest are identity fields, not artifact store references.',
        },
        'invalid-input',
        {
          artifactRef: input.artifactRef,
          ...(contentKind === undefined ? {} : { contentKind }),
        },
      )
    }
    if (contentKind === undefined) {
      return toolError(
        'extract_content requires contentKind with artifactRef (html, json, xml, text, or csv)',
        'invalid-input',
      )
    }
    if (context?.artifactStore === undefined) {
      return toolError(
        'extract_content requires an artifact store to read artifactRef',
        'artifact-error',
      )
    }
    let rawContent: string
    try {
      rawContent = await context.artifactStore.get(input.artifactRef)
    } catch (error) {
      return toolError(
        `extract_content could not read artifact ${input.artifactRef}: ${errorMessage(error)}`,
        'not-found',
      )
    }
    return {
      html: contentKind === 'html' ? rawContent : '',
      rawContent,
      artifactRef: input.artifactRef,
      contentKind,
      structuredText: contentKind === 'html' ? extractVisibleHtmlText(rawContent) : rawContent,
    }
  }

  if (typeof input.html === 'string') {
    return {
      html: input.html,
      rawContent: input.html,
      contentKind: 'html',
      structuredText: extractVisibleHtmlText(input.html),
    }
  }

  return toolError('extract_content requires html, snapshotId, or artifactRef', 'invalid-input')
}

function parseWebFetchContentKind(value: unknown): WebFetchContentKind | undefined {
  return value === 'html' ||
    value === 'json' ||
    value === 'xml' ||
    value === 'text' ||
    value === 'csv'
    ? value
    : undefined
}

function isContentFingerprint(value: string): boolean {
  return value.startsWith('webfetch:')
}

function extractVisibleHtmlText(html: string): string {
  return extractContentResult({
    html,
    maxHtmlLength: Math.max(1_000_000, html.length),
  }).text
}

function resolveExtractMaxBytes(
  inputMaxBytes: unknown,
  profileMaxBytes: number,
): number | undefined {
  if (inputMaxBytes === undefined) {
    return profileMaxBytes
  }
  if (typeof inputMaxBytes !== 'number' || !Number.isFinite(inputMaxBytes) || inputMaxBytes < 1) {
    return undefined
  }
  return Math.min(Math.floor(inputMaxBytes), profileMaxBytes)
}

function buildAutomaticExtractionFallback(
  resolved: ResolvedSnapshotInput,
  snapshotCache: PageSnapshotCache | undefined,
  maxBytes: number,
  baseDiagnostics: Record<string, unknown>,
  keyword: string | undefined,
): ToolResult {
  const contentKind = resolved.contentKind ?? 'html'
  const snapshot =
    resolved.snapshotId === undefined ? undefined : snapshotCache?.get(resolved.snapshotId)
  const recovery = buildRecoveryHints(
    resolved,
    snapshotCache,
    resolved.structuredText ?? resolved.rawContent ?? '',
    contentKind,
    snapshot,
  )
  const fallback = {
    matched: true,
    fallback: true,
    fallbackReason: 'keyword-no-match',
    ...(keyword === undefined ? {} : { keyword }),
    contentKind,
    available: recovery.headings,
    availableHeadings: recovery.headings,
    outline: recovery.outline,
    ranges: recovery.ranges,
    actionHint:
      'Exact keyword was not found; this bounded fallback returns the available outline and headings. Choose a specific heading or range for the next extraction.',
  }
  const content = JSON.stringify(fallback)
  return {
    content:
      Buffer.byteLength(content, 'utf8') > maxBytes
        ? truncateUtf8(content, maxBytes).text
        : content,
    diagnostics: {
      ...baseDiagnostics,
      matched: true,
      fallback: true,
      fallbackReason: 'keyword-no-match',
      contentKind,
    },
  }
}

function buildStructuredExtractionToolResult(
  extracted: StructuredRangeExtractionResult,
  maxBytes: number,
  baseDiagnostics: Record<string, unknown>,
): ToolResult {
  let final = extracted
  let content = encodeStructuredExtractionEnvelope(final)
  if (Buffer.byteLength(content, 'utf8') > maxBytes && final.matched) {
    const overhead = Buffer.byteLength(content, 'utf8') - Buffer.byteLength(final.text, 'utf8')
    const availableTextBytes = Math.max(0, maxBytes - overhead)
    const fitted = truncateUtf8(final.text, availableTextBytes)
    final = {
      ...final,
      text: fitted.text,
      truncated: true,
      hasMore: true,
    }
    content = encodeStructuredExtractionEnvelope(final)
    if (Buffer.byteLength(content, 'utf8') > maxBytes) {
      content = truncateUtf8(content, maxBytes).text
    }
  }

  const diagnostics = {
    ...baseDiagnostics,
    matched: final.matched,
    contentKind: final.contentKind,
    ...(final.path === undefined ? {} : { path: final.path }),
    ...(final.reason === undefined ? {} : { reason: final.reason }),
    ...(final.range === undefined ? {} : { range: final.range }),
    truncated: final.truncated,
    hasMore: final.hasMore,
    ...(final.nextRange === undefined ? {} : { nextRange: final.nextRange }),
    ...(final.nextItemStart === undefined ? {} : { nextItemStart: final.nextItemStart }),
    ...(final.recoveryRef === undefined ? {} : { recoveryRef: final.recoveryRef }),
    ...(final.nextRecoveryRef === undefined ? {} : { nextRecoveryRef: final.nextRecoveryRef }),
    ...(final.available === undefined ? {} : { available: final.available }),
    ...(final.availableHeadings === undefined
      ? {}
      : { availableHeadings: final.availableHeadings }),
    ...(final.outline === undefined ? {} : { outline: final.outline }),
    ...(final.ranges === undefined ? {} : { ranges: final.ranges }),
    ...(final.actionHint === undefined ? {} : { actionHint: final.actionHint }),
  }

  return {
    content,
    ...(final.matched
      ? final.truncated
        ? { truncated: true, terminationReason: 'size-limit' as const }
        : {}
      : {
          isError: true,
          errorCode:
            final.reason === 'invalid-path' || final.reason === 'invalid-range'
              ? ('invalid-input' as const)
              : ('not-found' as const),
          terminationReason: 'error' as const,
        }),
    diagnostics,
  }
}

function extractStructuredRangeWithinBudget(
  input: StructuredRangeExtractionInput,
  maxBytes: number,
): StructuredRangeExtractionResult {
  let textBudget = maxBytes
  let extracted = extractStructuredRange({ ...input, maxBytes: textBudget })
  for (let attempt = 0; attempt < 8; attempt++) {
    if (!extracted.matched) {
      break
    }
    const envelopeBytes = Buffer.byteLength(encodeStructuredExtractionEnvelope(extracted), 'utf8')
    if (envelopeBytes <= maxBytes) {
      break
    }
    const overflow = envelopeBytes - maxBytes
    const nextBudget = Math.max(1, Math.min(textBudget - 1, textBudget - overflow))
    if (nextBudget >= textBudget) {
      break
    }
    textBudget = nextBudget
    extracted = extractStructuredRange({ ...input, maxBytes: textBudget })
  }
  return extracted
}

interface RecoveryHints {
  readonly headings: readonly string[]
  readonly outline: readonly StructuredRecoveryOutlineItem[]
  readonly ranges: readonly StructuredRecoveryRangeHint[]
  readonly prefersOutline: boolean
}

function compactIndexForSnapshot(
  snapshot: PageSnapshot | undefined,
  text: string,
): CompactSearchIndex {
  if (snapshot === undefined) {
    return buildCompactSearchIndex(text)
  }
  const cached = COMPACT_INDEX_CACHE.get(snapshot)
  if (cached !== undefined) {
    return cached
  }
  const index = buildCompactSearchIndex(text)
  COMPACT_INDEX_CACHE.set(snapshot, index)
  return index
}

function buildRecoveryHints(
  resolved: ResolvedSnapshotInput,
  snapshotCache: PageSnapshotCache | undefined,
  fallbackText: string,
  contentKind: WebFetchContentKind,
  snapshotOverride?: PageSnapshot,
): RecoveryHints {
  const snapshot =
    snapshotOverride ??
    (resolved.snapshotId === undefined ? undefined : snapshotCache?.get(resolved.snapshotId))
  const headings =
    snapshot === undefined
      ? []
      : uniqueStrings(
          snapshot.segmentIndex.segments
            .filter((segment) => segment.kind === 'heading' && segment.preview !== undefined)
            .map((segment) => segment.preview as string),
        ).slice(0, MAX_RECOVERY_HEADINGS)
  const outline =
    snapshot === undefined
      ? []
      : snapshot.segmentIndex.segments.slice(0, MAX_RECOVERY_OUTLINE).map((segment) => ({
          id: segment.id,
          kind: segment.kind,
          ...(segment.preview === undefined ? {} : { preview: segment.preview }),
          byteStart: segment.byteStart,
          byteEnd: segment.byteEnd,
          recoveryRef: segment.recoveryRef,
        }))
  const rangeText =
    contentKind === 'html'
      ? (resolved.structuredText ?? fallbackText)
      : (resolved.rawContent ?? resolved.structuredText ?? fallbackText)
  const ranges = buildAvailableRanges(rangeText, contentKind)
  const prefersOutline =
    snapshot !== undefined &&
    (snapshot.partial === true ||
      snapshot.segmentIndex.segments.length > LARGE_SNAPSHOT_SEGMENT_THRESHOLD)
  return { headings, outline, ranges, prefersOutline }
}

function buildAvailableRanges(
  rawContent: string,
  contentKind: WebFetchContentKind,
): readonly StructuredRecoveryRangeHint[] {
  if (contentKind === 'json') {
    try {
      const parsed: unknown = JSON.parse(rawContent)
      if (Array.isArray(parsed)) {
        return [{ unit: 'items', start: 0, end: parsed.length, total: parsed.length }]
      }
    } catch {
      return []
    }
    return []
  }
  const totalLines = rawContent.length === 0 ? 0 : rawContent.split('\n').length
  if (contentKind === 'csv') {
    return totalLines === 0 ? [] : [{ unit: 'rows', start: 1, end: totalLines, total: totalLines }]
  }
  const totalBytes = Buffer.byteLength(rawContent, 'utf8')
  return [
    { unit: 'bytes', start: 0, end: totalBytes, total: totalBytes },
    ...(totalLines === 0
      ? []
      : [{ unit: 'lines' as const, start: 1, end: totalLines, total: totalLines }]),
  ]
}

function findFailureActionHint(prefersOutline: boolean): string {
  return prefersOutline
    ? 'No matching text was found. Use the outline or a segment recoveryRef to read a smaller section, then retry with a shorter normalized fragment or one of the available heading previews.'
    : 'No matching text was found. Try a shorter normalized fragment or one of the available heading previews, or use lineStart/lineEnd or byteStart/byteEnd.'
}

function selectorFailureActionHint(prefersOutline: boolean): string {
  return prefersOutline
    ? 'The selector or heading did not match. Use the outline or a segment recoveryRef to read a smaller section, or retry with one of the available headings/anchors.'
    : 'The selector or heading did not match. Use one of the available headings/anchors, or read a smaller range with lineStart/lineEnd or byteStart/byteEnd.'
}

function structuredFailureActionHint(
  reason: StructuredRangeExtractionResult['reason'],
  prefersOutline: boolean,
): string {
  switch (reason) {
    case 'keyword-no-match':
      return prefersOutline
        ? 'Keyword did not match. Use the outline or a segment recoveryRef to choose a smaller section, then retry with a heading or a shorter, more distinctive keyword.'
        : 'Keyword did not match the extracted visible text. Try one of the available heading previews with heading, or use lineStart/lineEnd or byteStart/byteEnd.'
    case 'line-range-out-of-bounds':
    case 'byte-range-out-of-bounds':
    case 'row-range-out-of-bounds':
    case 'item-range-out-of-bounds':
      return 'The requested range is outside the available content. Retry within the returned ranges hints, or use a heading/outline segment to read a smaller section.'
    case 'invalid-range':
      return 'The requested range is invalid for this content kind. Use the returned ranges or outline hints instead of guessing.'
    case 'json-path-no-match':
    case 'xml-path-no-match':
      return 'The requested path did not match. Choose one of the returned available keys or path previews instead of guessing.'
    case 'invalid-path':
      return 'The requested path is invalid for this content kind. Use the returned available keys or headings hints.'
    case 'empty-extraction':
      return 'No extractable text was found in this target. Use the outline or fetch a different source.'
    case undefined:
      return 'Use the available headings, outline, or ranges hints to choose a smaller extraction target.'
  }
}

function enrichStructuredExtractionFailure(
  extracted: StructuredRangeExtractionResult,
  resolved: ResolvedSnapshotInput,
  snapshotCache: PageSnapshotCache | undefined,
): StructuredRangeExtractionResult {
  if (extracted.matched) {
    return extracted
  }
  const contentKind = resolved.contentKind ?? extracted.contentKind
  const fallbackText =
    contentKind === 'html'
      ? (resolved.structuredText ?? resolved.rawContent ?? '')
      : (resolved.rawContent ?? resolved.structuredText ?? '')
  const hints = buildRecoveryHints(resolved, snapshotCache, fallbackText, contentKind)
  return {
    ...extracted,
    ...(hints.headings.length === 0 ? {} : { availableHeadings: hints.headings }),
    ...(extracted.reason === 'keyword-no-match' &&
    extracted.available === undefined &&
    hints.headings.length > 0
      ? { available: hints.headings }
      : {}),
    ...(hints.outline.length === 0 ? {} : { outline: hints.outline }),
    ...(hints.ranges.length === 0 ? {} : { ranges: hints.ranges }),
    ...(resolved.snapshotId === undefined
      ? {}
      : { recoveryRef: `snapshot:${resolved.snapshotId}#index` }),
    actionHint: structuredFailureActionHint(extracted.reason, hints.prefersOutline),
  }
}

function encodeStructuredExtractionEnvelope(result: StructuredRangeExtractionResult): string {
  return JSON.stringify({
    matched: result.matched,
    contentKind: result.contentKind,
    ...(result.path === undefined ? {} : { path: result.path }),
    ...(result.matched ? { text: result.text } : {}),
    ...(result.reason === undefined ? {} : { reason: result.reason }),
    ...(result.range === undefined ? {} : { range: result.range }),
    ...(result.matched ? { truncated: result.truncated, hasMore: result.hasMore } : {}),
    ...(result.nextRange === undefined ? {} : { nextRange: result.nextRange }),
    ...(result.nextItemStart === undefined ? {} : { nextItemStart: result.nextItemStart }),
    ...(result.recoveryRef === undefined ? {} : { recoveryRef: result.recoveryRef }),
    ...(result.nextRecoveryRef === undefined ? {} : { nextRecoveryRef: result.nextRecoveryRef }),
    ...(result.available === undefined ? {} : { available: result.available }),
    ...(result.availableHeadings === undefined
      ? {}
      : { availableHeadings: result.availableHeadings }),
    ...(result.outline === undefined ? {} : { outline: result.outline }),
    ...(result.ranges === undefined ? {} : { ranges: result.ranges }),
    ...(result.actionHint === undefined ? {} : { actionHint: result.actionHint }),
  })
}

function resolveHtmlInput(
  input: Record<string, unknown>,
  snapshotCache: PageSnapshotCache | undefined,
  toolName: string,
): ResolvedSnapshotInput | ToolResult {
  if (typeof input.snapshotId === 'string') {
    const snapshot = snapshotCache?.get(input.snapshotId)
    const html = snapshotCache?.getRawHtml(input.snapshotId)
    if (snapshot === undefined || html === undefined) {
      return toolError(`${toolName} could not find snapshot: ${input.snapshotId}`, 'not-found')
    }
    return {
      html,
      snapshotId: snapshot.snapshotId,
      baseUrl: snapshot.finalUrl,
      contentKind: snapshot.contentKind,
      structuredText: snapshot.text,
      ...(snapshot.structuredSummary === undefined
        ? {}
        : { structuredSummary: snapshot.structuredSummary }),
    }
  }
  if (typeof input.html === 'string') {
    return { html: input.html }
  }
  return toolError(`${toolName} requires html or snapshotId`, 'invalid-input')
}

interface ProjectedSegments {
  readonly segments: readonly Segment[]
  readonly returnedByKind: Readonly<Record<SegmentKind, number>>
  readonly totalSegments: number
  readonly segmentsTruncated: boolean
}

function projectSegments(
  segments: readonly Segment[],
  budget: ToolProfileBudget,
): ProjectedSegments {
  const ordered: Segment[] = []
  const orderedIds = new Set<string>()
  const addCandidate = (segment: Segment): void => {
    if (!orderedIds.has(segment.id)) {
      orderedIds.add(segment.id)
      ordered.push(segment)
    }
  }

  for (const kind of SEGMENT_KINDS) {
    const first = segments.find((segment) => segment.kind === kind)
    if (first !== undefined) {
      addCandidate(first)
    }
  }
  const priorityCount = ordered.length
  for (const segment of segments) {
    addCandidate(segment)
  }

  const selected: Segment[] = []
  let bytes = 0
  for (let index = 0; index < ordered.length; index++) {
    if (selected.length >= budget.maxFetchSegments) {
      break
    }
    const segment = ordered[index]
    if (segment === undefined) {
      continue
    }
    const projected: Segment = {
      ...segment,
      ...(segment.preview === undefined
        ? {}
        : { preview: truncateUtf8(segment.preview, budget.maxFetchSegmentPreviewBytes).text }),
    }
    const size = Buffer.byteLength(JSON.stringify(projected), 'utf8') + 1
    if (index >= priorityCount && selected.length > 0 && bytes + size > MAX_PAYLOAD_SEGMENT_BYTES) {
      break
    }
    selected.push(projected)
    bytes += size
  }

  selected.sort(compareSegments)
  const returnedByKind = emptySegmentKindCounts()
  for (const segment of selected) {
    returnedByKind[segment.kind] += 1
  }
  return {
    segments: selected,
    returnedByKind,
    totalSegments: segments.length,
    segmentsTruncated: selected.length < segments.length,
  }
}

function projectNavigation(
  links: readonly FetchedLink[],
  budget: ToolProfileBudget,
): ProjectedNavigation {
  const selected: FetchedLink[] = []
  let bytes = 0
  for (const link of links) {
    if (selected.length >= budget.maxFetchNavigationLinks) {
      break
    }
    const projected: FetchedLink = {
      text: truncateUtf8(link.text, MAX_NAVIGATION_TEXT_BYTES).text,
      href: link.href,
    }
    const size = Buffer.byteLength(JSON.stringify(projected), 'utf8') + 1
    if (selected.length > 0 && bytes + size > budget.maxFetchNavigationBytes) {
      break
    }
    selected.push(projected)
    bytes += size
  }
  return {
    links: selected,
    totalLinks: links.length,
    linksTruncated: selected.length < links.length,
  }
}

function emptySegmentKindCounts(): Record<SegmentKind, number> {
  return {
    body: 0,
    heading: 0,
    table: 0,
    list: 0,
    footnote: 0,
    appendix: 0,
    metadata: 0,
    navigation: 0,
    pagination: 0,
    link: 0,
  }
}

function compareSegments(left: Segment, right: Segment): number {
  if (left.byteStart !== right.byteStart) {
    return left.byteStart - right.byteStart
  }
  if (left.byteEnd !== right.byteEnd) {
    return right.byteEnd - left.byteEnd
  }
  return left.kind.localeCompare(right.kind)
}

function truncateUtf8(
  value: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) {
    return { text: value, truncated: false }
  }
  if (maxBytes <= 0) {
    return { text: '', truncated: value.length > 0 }
  }

  let bytes = 0
  let text = ''
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    if (bytes + characterBytes > maxBytes) {
      break
    }
    bytes += characterBytes
    text += character
  }
  return { text, truncated: true }
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback
  }
  return Math.max(0, Math.floor(value))
}

function uniqueStrings(values: readonly string[]): readonly string[] {
  return [...new Set(values)]
}

function toolError(message: string, errorCode: ToolErrorCode): ToolResult {
  return { content: message, isError: true, errorCode }
}

function hostCooldownToolResult(cooldown: HostFetchCooldown): ToolResult {
  const details = {
    error: 'host-cooldown',
    message: cooldown.actionHint,
    hostCooldown: { host: cooldown.host, failures: cooldown.failures },
    failureKind: 'transient',
    retryable: false,
    actionHint: cooldown.actionHint,
  }
  return {
    content: JSON.stringify(details),
    isError: true,
    errorCode: 'execution-error',
    terminationReason: 'error',
    diagnostics: {
      status: 'host-cooldown',
      hostCooldown: { host: cooldown.host, failures: cooldown.failures },
      actionHint: cooldown.actionHint,
    },
  }
}

function webFetchFailureToolResult(
  failure: RememberedFetchFailure,
  message: string,
  diagnostics?: WebFetchDiagnostics,
): ToolResult {
  const details: Record<string, unknown> = {
    error: failure.code,
    message,
    failureKind: failure.failureKind,
    retryable: failure.retryable,
    actionHint: failure.actionHint,
    ...(failure.statusCode === undefined ? {} : { statusCode: failure.statusCode }),
    ...(diagnostics?.contentType === undefined ? {} : { contentType: diagnostics.contentType }),
    ...(diagnostics?.contentKind === undefined ? {} : { contentKind: diagnostics.contentKind }),
  }
  const content = JSON.stringify(details)
  return {
    content,
    isError: true,
    errorCode: fetchFailureToolErrorCode(failure.code),
    terminationReason: fetchFailureTerminationReason(failure.code),
    diagnostics: {
      ...(diagnostics ?? {}),
      status: failure.code,
      errorCode: failure.code,
      failureKind: failure.failureKind,
      retryable: failure.retryable,
      actionHint: failure.actionHint,
    },
  }
}

function extractBudgetExhaustedFallback(
  claim: Extract<ExtractAttemptClaim, { readonly status: 'budget-exhausted' }>,
  resolved: ResolvedSnapshotInput,
  snapshotCache: PageSnapshotCache | undefined,
  maxBytes: number,
  baseDiagnostics: Record<string, unknown>,
): ToolResult {
  const contentKind = resolved.contentKind ?? 'html'
  const snapshot =
    resolved.snapshotId === undefined ? undefined : snapshotCache?.get(resolved.snapshotId)
  const recovery = buildRecoveryHints(
    resolved,
    snapshotCache,
    resolved.structuredText ?? resolved.rawContent ?? '',
    contentKind,
    snapshot,
  )
  const hasRecovery =
    recovery.headings.length > 0 || recovery.outline.length > 0 || recovery.ranges.length > 0
  if (!hasRecovery) {
    return extractBudgetExhaustedToolResult(claim, baseDiagnostics)
  }
  const actionHint =
    claim.scope === 'snapshot'
      ? 'The extract budget for this snapshot is exhausted. This bounded fallback shows the available outline, headings and ranges; synthesize from existing evidence or fetch a different source instead of extracting this snapshot again.'
      : 'The run extract budget is exhausted. This bounded fallback shows the available outline, headings and ranges; synthesize the best answer from the evidence already collected.'
  const fallback = {
    matched: true,
    fallback: true,
    fallbackReason: 'extract-budget-exhausted',
    budgetScope: claim.scope,
    limit: claim.limit,
    used: claim.used,
    contentKind,
    available: recovery.headings,
    availableHeadings: recovery.headings,
    outline: recovery.outline,
    ranges: recovery.ranges,
    actionHint,
  }
  const content = JSON.stringify(fallback)
  return {
    content:
      Buffer.byteLength(content, 'utf8') > maxBytes
        ? truncateUtf8(content, maxBytes).text
        : content,
    diagnostics: {
      ...baseDiagnostics,
      matched: true,
      fallback: true,
      fallbackReason: 'extract-budget-exhausted',
      budgetScope: claim.scope,
      contentKind,
    },
  }
}

function extractBudgetExhaustedToolResult(
  claim: Extract<ExtractAttemptClaim, { readonly status: 'budget-exhausted' }>,
  baseDiagnostics: Record<string, unknown>,
): ToolResult {
  const actionHint =
    claim.scope === 'snapshot'
      ? 'Stop extracting from this snapshot. Use the available outline or headings, existing evidence, or fetch a different source.'
      : 'Stop calling extract_content and synthesize the best answer from the evidence already collected.'
  const details = {
    matched: false,
    reason: 'extract-budget-exhausted',
    scope: claim.scope,
    limit: claim.limit,
    used: claim.used,
    actionHint,
  }
  return {
    content: JSON.stringify(details),
    isError: true,
    errorCode: 'resource-limit',
    terminationReason: 'budget-exhausted',
    diagnostics: { ...baseDiagnostics, ...details },
  }
}

function structuredExtractionError(
  details: Record<string, unknown>,
  errorCode: ToolErrorCode,
  baseDiagnostics: Record<string, unknown>,
): ToolResult {
  const content = JSON.stringify(details)
  return {
    content,
    isError: true,
    errorCode,
    terminationReason: 'error',
    diagnostics: { ...baseDiagnostics, ...details },
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
