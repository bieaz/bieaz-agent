import { canonicalizeToolUrl } from './executor.js'
import type { ToolResultSource } from './types.js'

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/iu

export function sourceIdentityKeys(source: ToolResultSource): readonly string[] {
  const keys = new Set<string>()
  const addUrlKey = (value: unknown): void => {
    const normalized = normalizeIdentityUrl(value)
    if (normalized !== undefined) {
      keys.add(`url:${normalized}`)
    }
  }
  const addDigestKey = (value: unknown): void => {
    const normalized = normalizeOptionalString(value)
    if (normalized !== undefined && DIGEST_PATTERN.test(normalized)) {
      keys.add(`digest:${normalized.toLowerCase()}`)
    }
  }

  addUrlKey(source.url)
  addUrlKey(source.finalUrl)
  addUrlKey(source.canonicalUrl)
  for (const redirect of source.redirectChain ?? []) {
    addUrlKey(redirect)
  }
  addURLOrDigestSourceIdKey(source.sourceId, addUrlKey, addDigestKey)
  addDigestKey(source.contentDigest)

  if (keys.size === 0) {
    const sourceId = normalizeOptionalString(source.sourceId)
    if (sourceId !== undefined) {
      keys.add(`source-id:${sourceId}`)
    }
  }
  return [...keys]
}

export function groupSourcesByIdentity<T extends ToolResultSource>(
  sources: readonly T[],
): readonly (readonly T[])[] {
  const parent = sources.map((_, index) => index)
  const find = (index: number): number => {
    let current = index
    while ((parent[current] ?? current) !== current) {
      current = parent[current] ?? current
    }
    let node = index
    while ((parent[node] ?? node) !== current) {
      const next = parent[node] ?? current
      parent[node] = current
      node = next
    }
    return current
  }
  const union = (left: number, right: number): void => {
    const leftRoot = find(left)
    const rightRoot = find(right)
    if (leftRoot !== rightRoot) {
      parent[Math.max(leftRoot, rightRoot)] = Math.min(leftRoot, rightRoot)
    }
  }

  const firstByKey = new Map<string, number>()
  for (const [index, source] of sources.entries()) {
    for (const key of sourceIdentityKeys(source)) {
      const existing = firstByKey.get(key)
      if (existing === undefined) {
        firstByKey.set(key, index)
      } else {
        union(existing, index)
      }
    }
  }

  const grouped = new Map<number, T[]>()
  for (const [index, source] of sources.entries()) {
    const root = find(index)
    const group = grouped.get(root) ?? []
    group.push(source)
    grouped.set(root, group)
  }
  return [...grouped.values()]
}

export function mergeToolResultSources(
  sources: readonly ToolResultSource[],
): readonly ToolResultSource[] {
  return groupSourcesByIdentity(sources).map((group) => mergeSourceIdentityFields(group))
}

export function mergeSourceIdentityFields(sources: readonly ToolResultSource[]): ToolResultSource {
  const first = sources[0]
  if (first === undefined) {
    throw new RangeError('at least one source is required')
  }

  const fetched = sources.find(
    (source) =>
      source.finalUrl?.trim() ||
      (source.redirectChain !== undefined && source.redirectChain.length > 0),
  )
  const digestSource =
    normalizeOptionalString(fetched?.contentDigest) !== undefined
      ? fetched
      : sources.find((source) => normalizeOptionalString(source.contentDigest) !== undefined)

  const url = firstNonEmpty(sources.map((source) => source.url))
  const finalUrl = firstNonEmpty(sources.map((source) => source.finalUrl))
  const canonicalCandidate = firstNonEmpty(sources.map((source) => source.canonicalUrl))
  const canonicalUrl = normalizeIdentityUrl(canonicalCandidate ?? finalUrl ?? url)
  const resolvedUrl = url ?? finalUrl ?? canonicalUrl
  const contentDigest = normalizeOptionalString(digestSource?.contentDigest)
  const sourceId =
    firstNonEmpty(sources.map((source) => source.sourceId)) ??
    canonicalUrl ??
    finalUrl ??
    url ??
    contentDigest ??
    'unknown-source'
  const domain = normalizeDomain(
    firstNonEmpty(sources.map((source) => source.domain)) ??
      domainFromUrl(canonicalUrl) ??
      domainFromUrl(finalUrl) ??
      domainFromUrl(url),
  )
  const redirectChain = uniqueStrings(
    sources.flatMap((source) =>
      (source.redirectChain ?? []).flatMap((value) => {
        const normalized = normalizeOptionalString(value)
        return normalized === undefined ? [] : [normalized]
      }),
    ),
  )
  const title = firstNonEmpty(sources.map((source) => source.title))
  const publishedAt = firstNonEmpty(sources.map((source) => source.publishedAt))
  const updatedAt = firstNonEmpty(sources.map((source) => source.updatedAt))
  const snippet = firstNonEmpty(sources.map((source) => source.snippet))
  const provider = firstNonEmpty(sources.map((source) => source.provider))
  const score = sources.find(
    (source) => typeof source.score === 'number' && Number.isFinite(source.score),
  )?.score
  const rank = sources.find(
    (source) =>
      typeof source.rank === 'number' && Number.isSafeInteger(source.rank) && source.rank >= 0,
  )?.rank

  return {
    sourceId,
    ...(title === undefined ? {} : { title }),
    ...(resolvedUrl === undefined ? {} : { url: resolvedUrl }),
    ...(finalUrl === undefined ? {} : { finalUrl }),
    ...(canonicalUrl === undefined ? {} : { canonicalUrl }),
    ...(redirectChain.length === 0 ? {} : { redirectChain }),
    ...(contentDigest === undefined ? {} : { contentDigest }),
    ...(domain === undefined ? {} : { domain }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(snippet === undefined ? {} : { snippet }),
    ...(provider === undefined ? {} : { provider }),
    ...(score === undefined ? {} : { score }),
    ...(rank === undefined ? {} : { rank }),
  }
}

function addURLOrDigestSourceIdKey(
  sourceId: unknown,
  addUrlKey: (value: unknown) => void,
  addDigestKey: (value: unknown) => void,
): void {
  const trimmed = normalizeOptionalString(sourceId)
  if (trimmed === undefined) {
    return
  }
  if (DIGEST_PATTERN.test(trimmed)) {
    addDigestKey(trimmed)
    return
  }
  if (isHttpUrl(trimmed)) {
    addUrlKey(trimmed)
  }
}

function normalizeIdentityUrl(value: unknown): string | undefined {
  const trimmed = normalizeOptionalString(value)
  if (trimmed === undefined) {
    return undefined
  }
  const normalized = canonicalizeToolUrl(trimmed)
  return isHttpUrl(normalized) ? normalized : undefined
}

function firstNonEmpty(values: readonly unknown[]): string | undefined {
  for (const value of values) {
    const trimmed = normalizeOptionalString(value)
    if (trimmed !== undefined) {
      return trimmed
    }
  }
  return undefined
}

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function normalizeDomain(domain: unknown): string | undefined {
  const trimmed = normalizeOptionalString(domain)
  return trimmed === undefined ? undefined : trimmed.toLowerCase().replace(/^www\./u, '')
}

function domainFromUrl(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined
  }
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./u, '')
  } catch {
    return undefined
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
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
