import {
  createBudgetExhaustedToolResult,
  createDuplicateToolResult,
  createRecallObservation,
  type RecallObservation,
  type ToolDefinition,
  type ToolExecutionContext,
  type ToolErrorCode,
  type ToolResult,
} from '@crawler-agent/core/index.js'
import type { WebFetchClient } from './client.js'
import { WebFetchError } from './errors.js'
import { extractContent } from './extract.js'
import { parseLinks } from './parse.js'
import { PageSnapshotCache } from './page-snapshot.js'
import type { PageSnapshot } from './page-snapshot.js'
import { SEGMENT_KINDS } from './segment-index.js'
import type { Segment } from './segment-index.js'

const DEFAULT_MAX_TEXT_BYTES = 4_000
const MAX_PAYLOAD_SEGMENTS = 40
const MAX_NAVIGATION_LINKS = 50

export interface FetchPageToolOptions {
  readonly snapshotCache?: PageSnapshotCache
  readonly maxTextBytes?: number
}

export function createFetchPageTool(
  client: WebFetchClient,
  options: FetchPageToolOptions = {},
): ToolDefinition {
  const snapshotCache = options.snapshotCache ?? new PageSnapshotCache()
  const maxTextBytes = normalizeLimit(options.maxTextBytes, DEFAULT_MAX_TEXT_BYTES)

  return {
    name: 'fetch_page',
    description:
      'Fetch a web page and return a bounded readable snapshot, page quality, navigation summary, and recoverable segment references.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The URL to fetch.' },
        maxBytes: { type: 'integer', minimum: 1, description: 'Maximum response size in bytes.' },
        timeoutMs: { type: 'integer', minimum: 1, description: 'Request timeout in milliseconds.' },
        retainRawHtml: {
          type: 'boolean',
          description:
            'Persist the original HTML to the configured artifact store and return its reference.',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async execute(input, context) {
      const runState = context?.runState
      let maxRedirects: number | undefined
      if (runState !== undefined) {
        const claim = runState.claimFetch(String(input.url))
        if (claim.status === 'duplicate') {
          return createDuplicateToolResult(claim)
        }
        if (claim.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(claim)
        }
        maxRedirects = runState.remainingRedirects()
      }

      let snapshot: PageSnapshot
      try {
        snapshot = await snapshotCache.getOrFetch(
          {
            url: String(input.url),
            ...(typeof input.maxBytes === 'number' ? { maxBytes: input.maxBytes } : {}),
            ...(typeof input.timeoutMs === 'number' ? { timeoutMs: input.timeoutMs } : {}),
            ...(maxRedirects === undefined ? {} : { maxRedirects }),
          },
          (request) =>
            client.fetchPage({
              url: request.url,
              ...(request.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
              ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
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
        throw error
      }

      if (runState !== undefined) {
        const recorded = runState.recordRedirects(snapshot.redirects.length)
        if (recorded.status === 'budget-exhausted') {
          return createBudgetExhaustedToolResult(recorded)
        }
      }

      let rawHtmlArtifactRef: string | undefined
      if (input.retainRawHtml === true) {
        const retention = await retainRawHtml(snapshot, snapshotCache, context)
        if (typeof retention !== 'string') {
          return retention
        }
        rawHtmlArtifactRef = retention
      }

      const fullText = snapshot.text
      const boundedText = truncateUtf8(fullText, maxTextBytes)
      const fullTextBytes = Buffer.byteLength(fullText, 'utf8')
      const retainedTextBytes = Buffer.byteLength(boundedText.text, 'utf8')
      const fetchRecall = createFetchRecall(snapshot)
      const extractRecall = createExtractRecall(snapshot)
      const contextRecall = createRecallObservation({
        stage: 'context',
        discoveredCount: fullTextBytes,
        retainedCount: retainedTextBytes,
        ...(fullTextBytes > retainedTextBytes
          ? { droppedReasons: { 'content-budget': fullTextBytes - retainedTextBytes } }
          : {}),
      })

      const projectedSegments = projectSegments(snapshot.segmentIndex.segments)
      const indexRecoveryRef = `snapshot:${snapshot.snapshotId}#index`
      const segmentRefs = uniqueStrings([
        indexRecoveryRef,
        ...projectedSegments.map((segment) => segment.recoveryRef),
      ])
      const navigationLinks = snapshot.links.slice(0, MAX_NAVIGATION_LINKS)
      const artifactRefs = uniqueStrings([
        ...(snapshot.artifactRef === undefined ? [] : [snapshot.artifactRef]),
        ...(rawHtmlArtifactRef === undefined ? [] : [rawHtmlArtifactRef]),
      ])

      const payload = {
        snapshotId: snapshot.snapshotId,
        finalUrl: snapshot.finalUrl,
        status: snapshot.status,
        ...(snapshot.contentType === undefined ? {} : { contentType: snapshot.contentType }),
        ...(snapshot.contentLength === undefined ? {} : { contentLength: snapshot.contentLength }),
        ...(snapshot.title === undefined ? {} : { title: snapshot.title }),
        ...(snapshot.description === undefined ? {} : { description: snapshot.description }),
        ...(snapshot.ogTitle === undefined ? {} : { ogTitle: snapshot.ogTitle }),
        ...(snapshot.ogImage === undefined ? {} : { ogImage: snapshot.ogImage }),
        text: boundedText.text,
        textTruncated: boundedText.truncated,
        navigation: {
          links: navigationLinks,
          totalLinks: snapshot.links.length,
          ...(snapshot.links.length > navigationLinks.length ? { linksTruncated: true } : {}),
        },
        segmentIndex: {
          recoveryRef: indexRecoveryRef,
          byKind: { ...snapshot.segmentIndex.byKind },
          segments: projectedSegments,
        },
        ...(snapshot.artifactRef === undefined ? {} : { artifactRef: snapshot.artifactRef }),
        ...(rawHtmlArtifactRef === undefined ? {} : { rawHtmlArtifactRef }),
        pageQuality: snapshot.pageQuality,
        recall: {
          fetch: fetchRecall,
          extract: extractRecall,
          context: contextRecall,
        },
        truncated: boundedText.truncated,
        redirects: snapshot.redirects,
        ...(snapshot.diagnostics === undefined ? {} : { diagnostics: snapshot.diagnostics }),
      }

      const content = JSON.stringify(payload)
      const contentBytes = Buffer.byteLength(content, 'utf8')
      return {
        content,
        rawResultBytes: contentBytes,
        providerContextBytes: contentBytes,
        estimatedTokens: Math.ceil(contentBytes / 4),
        truncated: boundedText.truncated,
        terminationReason: boundedText.truncated ? 'size-limit' : 'completed',
        artifactRefs,
        segmentRefs,
        diagnostics: {
          ...(snapshot.diagnostics ?? {}),
          snapshotId: snapshot.snapshotId,
          recall: fetchRecall,
        },
      }
    },
  }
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
      'Extract readable text from an HTML document or a stored fetch_page snapshot, optionally from a CSS selector.',
    parameters: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'The HTML document to parse.' },
        snapshotId: {
          type: 'string',
          description: 'A fetch_page snapshot identifier to read without downloading again.',
        },
        selector: { type: 'string', description: 'Optional CSS selector.' },
      },
      additionalProperties: false,
    },
    execute(input) {
      const snapshotInput = resolveHtmlInput(input, snapshotCache, 'extract_content')
      if ('content' in snapshotInput) {
        return snapshotInput
      }
      const content = extractContent({
        html: snapshotInput.html,
        ...(typeof input.selector === 'string' ? { selector: input.selector } : {}),
      })
      return {
        content,
        ...(snapshotInput.snapshotId === undefined
          ? {}
          : { diagnostics: { snapshotId: snapshotInput.snapshotId } }),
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

function resolveHtmlInput(
  input: Record<string, unknown>,
  snapshotCache: PageSnapshotCache | undefined,
  toolName: string,
): { readonly html: string; readonly snapshotId?: string; readonly baseUrl?: string } | ToolResult {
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
    }
  }
  if (typeof input.html === 'string') {
    return { html: input.html }
  }
  return toolError(`${toolName} requires html or snapshotId`, 'invalid-input')
}

function projectSegments(segments: readonly Segment[]): readonly Segment[] {
  const selected: Segment[] = []
  const selectedIds = new Set<string>()
  const add = (segment: Segment): void => {
    if (selected.length >= MAX_PAYLOAD_SEGMENTS || selectedIds.has(segment.id)) {
      return
    }
    selectedIds.add(segment.id)
    selected.push(segment)
  }

  for (const kind of SEGMENT_KINDS) {
    const first = segments.find((segment) => segment.kind === kind)
    if (first !== undefined) {
      add(first)
    }
  }
  for (const segment of segments) {
    if (selected.length >= MAX_PAYLOAD_SEGMENTS) {
      break
    }
    add(segment)
  }

  return selected.sort(compareSegments)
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
