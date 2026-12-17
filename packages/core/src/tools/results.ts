import { createHash } from 'node:crypto'
import type {
  CreateToolResultOptions,
  ProcessToolResultOptions,
  ToolResult,
  ToolResultBudgetTracker,
  ToolResultBudgetTrackerOptions,
  ToolResultDeduplicator,
  ToolResultDuplicateMatch,
  ToolResultMessageMetadata,
} from './types.js'

const DEFAULT_SUMMARY_BYTES = 160
const NEAR_DUPLICATE_THRESHOLD = 0.88
const NEAR_DUPLICATE_LENGTH_WEIGHT = 0.5
const MAX_SIMHASH_FEATURES = 4096

interface RememberedResult {
  readonly content: string
  readonly digest: string
  readonly signature: SimHashSignature
}

interface SimHashSignature {
  readonly low: number
  readonly high: number
}

export function createToolResult(
  input: ToolResult,
  options: CreateToolResultOptions = {},
): ToolResult {
  const normalizedContent = normalizeContent(input.content)
  const digest = contentDigest(normalizedContent)
  const rawResultBytes = Buffer.byteLength(input.content, 'utf8')
  const duplicateMatch = options.deduplicator?.classify(input.content, digest)
  const maxBytes = effectiveLimit(options.maxBytes, duplicateMatch)
  const maxEstimatedTokens = effectiveLimit(options.maxEstimatedTokens, duplicateMatch)
  const byteLimit = combinedByteLimit(maxBytes, maxEstimatedTokens)
  const timeLimit = normalizeLimit(options.maxTimeMs)
  const timeLimitReached =
    timeLimit !== undefined && normalizeElapsed(options.elapsedMs ?? 0) >= timeLimit

  let content: string
  let truncated: boolean
  let terminationReason: ToolResult['terminationReason']

  if (timeLimitReached) {
    content = ''
    truncated = true
    terminationReason = 'time-limit'
  } else if (byteLimit !== undefined && rawResultBytes > byteLimit) {
    content = truncateUtf8(input.content, byteLimit)
    truncated = true
    terminationReason = 'size-limit'
  } else {
    content = input.content
    truncated = input.truncated === true
    terminationReason = input.terminationReason ?? (input.isError === true ? 'error' : 'completed')
  }

  const providerContextBytes = Buffer.byteLength(content, 'utf8')
  const estimatedTokens = Math.ceil(providerContextBytes / 4)
  const contentSummary = summarizeContent(
    normalizedContent,
    options.maxSummaryBytes ?? DEFAULT_SUMMARY_BYTES,
  )
  const metadata: ToolResultMessageMetadata = {
    ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
    rawResultBytes,
    providerContextBytes,
    estimatedTokens,
    truncated,
    terminationReason,
    artifactRefs: input.artifactRefs ?? [],
    ...(input.segmentRefs === undefined ? {} : { segmentRefs: input.segmentRefs }),
    contentDigest: digest,
    contentSummary,
    ...(duplicateMatch === undefined
      ? {}
      : {
          duplicate: duplicateMatch.kind,
          duplicateOf: duplicateMatch.duplicateOf,
          duplicateSimilarity: duplicateMatch.similarity,
        }),
  }

  if (duplicateMatch === undefined) {
    options.deduplicator?.remember(input.content, digest)
  }

  return {
    ...input,
    ...metadata,
    content,
  }
}

export async function processToolResult(
  input: ToolResult,
  options: ProcessToolResultOptions = {},
): Promise<ToolResult> {
  const result = createToolResult(input, options)
  const requiresArtifact =
    options.artifactStore !== undefined &&
    result.terminationReason === 'size-limit' &&
    result.truncated === true &&
    input.content.length > 0

  if (!requiresArtifact || options.artifactStore === undefined) {
    return result
  }

  try {
    const artifact = await options.artifactStore.put(input.content)
    const artifactRefs = appendUnique(result.artifactRefs ?? [], artifact.ref)
    return {
      ...result,
      artifactRefs,
      diagnostics: withArtifactDiagnostic(result.diagnostics, {
        status: artifact.status,
        dedupeReason: artifact.dedupeReason,
        ref: artifact.ref,
        bytes: artifact.bytes,
        estimatedTokens: artifact.estimatedTokens,
      }),
    }
  } catch (error) {
    return {
      ...result,
      isError: true,
      errorCode: 'artifact-error',
      truncated: true,
      terminationReason: 'error',
      diagnostics: withArtifactDiagnostic(result.diagnostics, {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      }),
    }
  }
}

export function createToolResultDeduplicator(): ToolResultDeduplicator {
  const byDigest = new Map<string, RememberedResult>()
  const remembered: RememberedResult[] = []

  return {
    classify(content, digest) {
      const exact = byDigest.get(digest)
      if (exact !== undefined) {
        return {
          kind: 'exact',
          duplicateOf: exact.digest,
          similarity: 1,
        }
      }
      if (remembered.length === 0) {
        return undefined
      }

      const normalized = normalizeContent(content)
      const signature = computeSimHash(normalized)
      let best: ToolResultDuplicateMatch | undefined
      for (const candidate of remembered) {
        const simhashSimilarity = signatureSimilarity(signature, candidate.signature)
        const lengthRatio = contentLengthRatio(normalized, candidate.content)
        const similarity = Math.min(
          0.999999,
          simhashSimilarity * (1 - NEAR_DUPLICATE_LENGTH_WEIGHT) +
            lengthRatio * NEAR_DUPLICATE_LENGTH_WEIGHT,
        )
        if (
          similarity >= NEAR_DUPLICATE_THRESHOLD &&
          (best === undefined || similarity > best.similarity)
        ) {
          best = {
            kind: 'near',
            duplicateOf: candidate.digest,
            similarity,
          }
        }
      }
      return best
    },

    remember(content, digest) {
      if (byDigest.has(digest)) {
        return
      }
      const normalized = normalizeContent(content)
      const entry: RememberedResult = {
        content: normalized,
        digest,
        signature: computeSimHash(normalized),
      }
      byDigest.set(digest, entry)
      remembered.push(entry)
    },
  }
}

export function createToolResultBudgetTracker(
  options: ToolResultBudgetTrackerOptions,
): ToolResultBudgetTracker {
  const maxBytes = normalizeLimit(options.maxBytes)
  const maxEstimatedTokens = normalizeLimit(options.maxEstimatedTokens)
  const maxTimeMs = normalizeLimit(options.maxTimeMs)
  let usage = {
    bytes: 0,
    estimatedTokens: 0,
    elapsedMs: 0,
  }

  return {
    get usage() {
      return { ...usage }
    },

    consume(next) {
      usage = {
        bytes: addUsage(usage.bytes, next.bytes),
        estimatedTokens: addUsage(usage.estimatedTokens, next.estimatedTokens),
        elapsedMs: addUsage(usage.elapsedMs, next.elapsedMs),
      }
    },

    remaining() {
      return {
        ...(maxBytes === undefined ? {} : { maxBytes: Math.max(0, maxBytes - usage.bytes) }),
        ...(maxEstimatedTokens === undefined
          ? {}
          : { maxEstimatedTokens: Math.max(0, maxEstimatedTokens - usage.estimatedTokens) }),
        ...(maxTimeMs === undefined ? {} : { maxTimeMs: Math.max(0, maxTimeMs - usage.elapsedMs) }),
      }
    },
  }
}

function normalizeContent(content: string): string {
  return content.normalize('NFC').replace(/\r\n?/g, '\n')
}

function contentDigest(normalizedContent: string): string {
  const digest = createHash('sha256').update(normalizedContent, 'utf8').digest('hex')
  return `sha256:${digest}`
}

function effectiveLimit(
  value: number | undefined,
  duplicateMatch: ToolResultDuplicateMatch | undefined,
): number | undefined {
  const limit = normalizeLimit(value)
  if (limit === undefined || duplicateMatch?.kind !== 'near') {
    return limit
  }
  return Math.floor(limit / 2)
}

function combinedByteLimit(
  maxBytes: number | undefined,
  maxEstimatedTokens: number | undefined,
): number | undefined {
  const tokenByteLimit = maxEstimatedTokens === undefined ? undefined : maxEstimatedTokens * 4
  if (maxBytes === undefined) {
    return tokenByteLimit
  }
  if (tokenByteLimit === undefined) {
    return maxBytes
  }
  return Math.min(maxBytes, tokenByteLimit)
}

function truncateUtf8(content: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return ''
  }
  let bytes = 0
  let output = ''
  for (const character of content) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    if (bytes + characterBytes > maxBytes) {
      break
    }
    output += character
    bytes += characterBytes
  }
  return output
}

function summarizeContent(content: string, maxBytes: number): string {
  const limit = normalizeLimit(maxBytes) ?? 0
  if (limit === 0 || content.length === 0) {
    return ''
  }
  const singleLine = content.replace(/\s+/gu, ' ').trim()
  return truncateUtf8(singleLine, limit)
}

function normalizeLimit(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined
  }
  return Math.max(0, Math.floor(value))
}

function normalizeElapsed(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.max(0, value)
}

function addUsage(current: number, next: number | undefined): number {
  if (next === undefined || !Number.isFinite(next)) {
    return current
  }
  return Math.min(Number.MAX_SAFE_INTEGER, current + Math.max(0, next))
}

function appendUnique(values: readonly string[], next: string): readonly string[] {
  return values.includes(next) ? [...values] : [...values, next]
}

function withArtifactDiagnostic(
  diagnostics: unknown,
  artifact: Readonly<Record<string, unknown>>,
): unknown {
  const root = isRecord(diagnostics) ? { ...diagnostics } : {}
  if (diagnostics !== undefined && !isRecord(diagnostics)) {
    root.previousDiagnostics = diagnostics
  }
  const existingEnvelope = isRecord(root.resultEnvelope) ? root.resultEnvelope : {}
  return {
    ...root,
    resultEnvelope: {
      ...existingEnvelope,
      artifact,
    },
  }
}

function computeSimHash(content: string): SimHashSignature {
  const weights = new Int32Array(64)
  const features = simHashFeatures(content)
  for (const feature of features) {
    const first = fnv1a32(feature, 0x811c9dc5)
    const second = fnv1a32(feature, 0x9e3779b9)
    for (let index = 0; index < 32; index++) {
      weights[index] = (weights[index] ?? 0) + (((first >>> index) & 1) === 1 ? 1 : -1)
      weights[32 + index] = (weights[32 + index] ?? 0) + (((second >>> index) & 1) === 1 ? 1 : -1)
    }
  }

  let low = 0
  let high = 0
  for (let index = 0; index < 32; index++) {
    if ((weights[index] ?? 0) > 0) {
      low = (low | (1 << index)) >>> 0
    }
    if ((weights[32 + index] ?? 0) > 0) {
      high = (high | (1 << index)) >>> 0
    }
  }
  return { low, high }
}

function simHashFeatures(content: string): readonly string[] {
  if (content.length === 0) {
    return []
  }
  const words = content.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  let features: string[]
  if (words.length >= 4) {
    features = []
    for (let index = 0; index + 1 < words.length; index++) {
      const first = words[index]
      const second = words[index + 1]
      if (first !== undefined && second !== undefined) {
        features.push(`${first} ${second}`)
      }
    }
  } else {
    const characters = Array.from(content)
    if (characters.length < 4) {
      return [content]
    }
    features = []
    for (let index = 0; index + 4 <= characters.length; index++) {
      features.push(characters.slice(index, index + 4).join(''))
    }
  }

  if (features.length <= MAX_SIMHASH_FEATURES) {
    return features
  }
  const stride = Math.ceil(features.length / MAX_SIMHASH_FEATURES)
  const sampled: string[] = []
  for (
    let index = 0;
    index < features.length && sampled.length < MAX_SIMHASH_FEATURES;
    index += stride
  ) {
    const feature = features[index]
    if (feature !== undefined) {
      sampled.push(feature)
    }
  }
  return sampled
}

function fnv1a32(value: string, seed: number): number {
  let hash = seed >>> 0
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    hash ^= code & 0xff
    hash = Math.imul(hash, 0x01000193) >>> 0
    hash ^= code >>> 8
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

function signatureSimilarity(left: SimHashSignature, right: SimHashSignature): number {
  const distance = popcount32(left.low ^ right.low) + popcount32(left.high ^ right.high)
  return 1 - distance / 64
}

function popcount32(value: number): number {
  let count = value >>> 0
  count -= (count >>> 1) & 0x55555555
  count = (count & 0x33333333) + ((count >>> 2) & 0x33333333)
  return (((count + (count >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

function contentLengthRatio(left: string, right: string): number {
  const longest = Math.max(left.length, right.length)
  if (longest === 0) {
    return 1
  }
  return Math.min(left.length, right.length) / longest
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
