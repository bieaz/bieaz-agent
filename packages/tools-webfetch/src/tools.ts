import {
  createBudgetExhaustedToolResult,
  createDuplicateToolResult,
  createRecallObservation,
  estimateTextTokens,
  resolveToolProfileBudget,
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
  rememberDeterministicFailure,
  type RememberedFetchFailure,
} from './failure-policy.js'
import { parseLinks } from './parse.js'
import { extractStructuredRange } from './range-extraction.js'
import type { StructuredRangeExtractionResult } from './range-extraction.js'
import { PageSnapshotCache } from './page-snapshot.js'
import type { PageSnapshot } from './page-snapshot.js'
import { SEGMENT_KINDS } from './segment-index.js'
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

export interface FetchPageToolOptions {
  readonly snapshotCache?: PageSnapshotCache
  readonly maxTextBytes?: number
  readonly softMaxBytes?: number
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
      'Fetch a web page and return a bounded readable snapshot, page quality, navigation summary, recoverable segment references, and structured content metadata.',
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

      let snapshot: PageSnapshot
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
              ...(request.maxRedirects === undefined ? {} : { maxRedirects: request.maxRedirects }),
            }),
        )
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
          const classification = classifyWebFetchFailure(error.code, error.diagnostics?.statusCode)
          const failure: RememberedFetchFailure = {
            code: error.code,
            ...(error.diagnostics?.statusCode === undefined
              ? {}
              : { statusCode: error.diagnostics.statusCode }),
            ...classification,
          }
          rememberDeterministicFailure(runState, url, failure)
          return webFetchFailureToolResult(failure, error.message, error.diagnostics)
        }
        throw error
      }

      if (runState !== undefined) {
        const recorded = runState.recordRedirects(snapshot.redirects.length)
        if (recorded.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(recorded)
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
      if (input.retainRawHtml === true) {
        const retention = await retainRawHtml(snapshot, snapshotCache, context)
        if (typeof retention !== 'string') {
          return retention
        }
        rawHtmlArtifactRef = retention
      }
      let partialArtifactRef: string | undefined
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
      const boundedText = truncateUtf8(fullText, maxTextBytes)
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
          snapshotId: snapshot.snapshotId,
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
    return {
      snapshotId: snapshot.snapshotId,
      finalUrl: snapshot.finalUrl,
      status: snapshot.status,
      contentKind: snapshot.contentKind,
      ...(snapshot.contentDigest === undefined ? {} : { contentDigest: snapshot.contentDigest }),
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
  const metadataTarget = Math.max(0, input.maxPayloadBytes - Math.min(maxTextBytes, 1_024))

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
  if (baseBytes > input.maxPayloadBytes) {
    segments = []
    links = []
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
    description:
      'Extract readable text from HTML or a stored snapshot/artifact, including JSON paths, text ranges, CSV rows, and XML paths.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'The HTML document to parse.' },
        snapshotId: {
          type: 'string',
          description: 'A fetch_page snapshot identifier to read without downloading again.',
        },
        artifactRef: {
          type: 'string',
          description:
            'A stored artifact reference to read when the snapshot cache no longer has the page.',
        },
        contentKind: {
          type: 'string',
          enum: ['html', 'json', 'xml', 'text', 'csv'],
          description: 'Content kind used with artifactRef when reading stored raw content.',
        },
        selector: { type: 'string', description: 'Optional CSS selector.' },
        heading: {
          type: 'string',
          description: 'Optional heading text to extract its bounded section.',
        },
        anchor: {
          type: 'string',
          description: 'Optional element id or anchor to extract.',
        },
        jsonPath: {
          type: 'string',
          description: 'Optional JSON path using $, .key, [index], and [key] segments.',
        },
        xmlPath: {
          type: 'string',
          description: 'Optional XML element path using /root/child[index]/name (0-based index).',
        },
        lineStart: {
          type: 'integer',
          minimum: 1,
          description: '1-based inclusive line or CSV row start.',
        },
        lineEnd: {
          type: 'integer',
          minimum: 1,
          description: '1-based inclusive line or CSV row end.',
        },
        byteStart: { type: 'integer', minimum: 0, description: '0-based UTF-8 byte range start.' },
        byteEnd: {
          type: 'integer',
          minimum: 0,
          description: '0-based UTF-8 byte range end (exclusive).',
        },
        keyword: {
          type: 'string',
          description: 'Optional keyword to locate a bounded text window.',
        },
        contextLines: {
          type: 'integer',
          minimum: 0,
          description: 'Lines of context around a keyword match.',
        },
        includeHeader: {
          type: 'boolean',
          description: 'Include the CSV header row when extracting later rows.',
        },
        itemStart: { type: 'integer', minimum: 0, description: '0-based JSON array item start.' },
        itemEnd: {
          type: 'integer',
          minimum: 0,
          description: '0-based JSON array item end (exclusive).',
        },
        maxBytes: { type: 'integer', minimum: 1, description: 'Optional output byte budget.' },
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
      const baseDiagnostics = {
        ...(resolved.snapshotId === undefined ? {} : { snapshotId: resolved.snapshotId }),
        ...(resolved.artifactRef === undefined ? {} : { artifactRef: resolved.artifactRef }),
        ...(resolved.contentKind === undefined ? {} : { contentKind: resolved.contentKind }),
      }
      const hasHtmlTarget = selector !== undefined || heading !== undefined || anchor !== undefined
      const hasStructuredTarget =
        jsonPath !== undefined ||
        xmlPath !== undefined ||
        lineStart !== undefined ||
        lineEnd !== undefined ||
        byteStart !== undefined ||
        byteEnd !== undefined ||
        keyword !== undefined ||
        itemStart !== undefined ||
        itemEnd !== undefined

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
          const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxFetchTextBytes)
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
        const maxBytes = resolveExtractMaxBytes(input.maxBytes, profileBudget.maxFetchTextBytes)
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
        const extracted = extractStructuredRange({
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
          maxBytes,
        })
        return buildStructuredExtractionToolResult(extracted, maxBytes, baseDiagnostics)
      }

      if (hasStructuredTarget) {
        return structuredExtractionError(
          {
            matched: false,
            reason: 'structured-target-not-supported',
            contentKind: resolved.contentKind ?? 'html',
          },
          'invalid-input',
          baseDiagnostics,
        )
      }

      const result = extractContentResult({
        html: resolved.html,
        ...(selector === undefined ? {} : { selector }),
        ...(heading === undefined ? {} : { heading }),
        ...(anchor === undefined ? {} : { anchor }),
      })
      if (!result.matched) {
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
      structuredText: rawContent,
    }
  }

  if (typeof input.html === 'string') {
    return {
      html: input.html,
      rawContent: input.html,
      contentKind: 'html',
      structuredText: input.html,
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
    ...(final.recoveryRef === undefined ? {} : { recoveryRef: final.recoveryRef }),
    ...(final.nextRecoveryRef === undefined ? {} : { nextRecoveryRef: final.nextRecoveryRef }),
    ...(final.available === undefined ? {} : { available: final.available }),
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
    ...(result.recoveryRef === undefined ? {} : { recoveryRef: result.recoveryRef }),
    ...(result.nextRecoveryRef === undefined ? {} : { nextRecoveryRef: result.nextRecoveryRef }),
    ...(result.available === undefined ? {} : { available: result.available }),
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
