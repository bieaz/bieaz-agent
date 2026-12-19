export const SEARCH_SOURCE_QUALITY_STATUSES = [
  'ok',
  'empty',
  'captcha',
  'anti-bot',
  'login-required',
  'http-error',
  'unknown',
] as const

export type SearchSourceQualityStatus = (typeof SEARCH_SOURCE_QUALITY_STATUSES)[number]

export type SearchSourceQualityInput =
  | SearchSourceQualityStatus
  | {
      readonly status: SearchSourceQualityStatus
    }

export interface SearchSourceCandidate {
  readonly sourceId?: string
  readonly title: string
  readonly url: string
  readonly provider?: string
  readonly rank?: number
  readonly score?: number
  readonly finalUrl?: string
  readonly canonicalUrl?: string
  readonly redirectChain?: readonly string[]
  readonly contentDigest?: string
  readonly domain?: string
  readonly publishedAt?: string
  readonly updatedAt?: string
  readonly quality?: SearchSourceQualityInput
}

export interface RankSearchSourcesOptions {
  readonly preferredDomains?: readonly string[]
  readonly maxResults?: number
  readonly canonicalizeUrl?: (url: string) => string
  readonly freshnessWeight?: number
  readonly freshnessReferenceTimeMs?: number
}

export interface RankedSearchSource {
  readonly sourceId?: string
  readonly title: string
  readonly url: string
  readonly provider: string
  readonly providerRank: number
  readonly rank: number
  readonly domain: string
  readonly quality: SearchSourceQualityStatus
  readonly sourceIndependence: number
  readonly sourceIndependenceGroup: string
  readonly score: number
  readonly reasons: readonly string[]
  readonly finalUrl?: string
  readonly canonicalUrl?: string
  readonly redirectChain?: readonly string[]
  readonly contentDigest?: string
  readonly publishedAt?: string
  readonly updatedAt?: string
  readonly freshness?: number
}

interface WorkingSource {
  readonly candidate: SearchSourceCandidate
  readonly originalIndex: number
  readonly url: string
  readonly domain: string
  readonly quality: SearchSourceQualityStatus
  readonly provider: string
  readonly providerRank: number
  readonly canonicalUrl: string
  readonly finalUrl?: string
  readonly redirectChain: readonly string[]
  readonly contentDigest?: string
  readonly publishedAt?: string
  readonly updatedAt?: string
  readonly freshness?: number
}

const TRACKING_PARAMETER_PATTERN = /^(?:utm_.+|fbclid|gclid|msclkid|mc_cid|mc_eid)$/iu
const QUALITY_SCORES: Readonly<Record<SearchSourceQualityStatus, number>> = {
  ok: 1,
  unknown: 0.7,
  empty: 0.35,
  'http-error': 0.2,
  captcha: 0.1,
  'anti-bot': 0.1,
  'login-required': 0.1,
}

export function rankSearchSources(
  candidates: readonly SearchSourceCandidate[],
  options: RankSearchSourcesOptions = {},
): readonly RankedSearchSource[] {
  if (
    options.maxResults !== undefined &&
    (!Number.isFinite(options.maxResults) || options.maxResults < 0)
  ) {
    throw new RangeError('maxResults must be a non-negative finite number')
  }
  if (
    options.freshnessWeight !== undefined &&
    (!Number.isFinite(options.freshnessWeight) || options.freshnessWeight < 0)
  ) {
    throw new RangeError('freshnessWeight must be a non-negative finite number')
  }
  if (
    options.freshnessReferenceTimeMs !== undefined &&
    !Number.isFinite(options.freshnessReferenceTimeMs)
  ) {
    throw new RangeError('freshnessReferenceTimeMs must be a finite number')
  }

  const canonicalize = options.canonicalizeUrl ?? normalizeSourceUrl
  const freshnessWeight = options.freshnessWeight ?? 0
  const freshnessReferenceTimeMs = options.freshnessReferenceTimeMs ?? Date.now()
  const working: WorkingSource[] = []
  const seenUrls = new Set<string>()

  for (const [originalIndex, candidate] of candidates.entries()) {
    const url = canonicalize(candidate.url)
    if (url.length === 0 || seenUrls.has(url)) {
      continue
    }
    seenUrls.add(url)

    const domain = resolveDomain(candidate.domain, url)
    const providerRank = normalizeRank(candidate.rank, originalIndex + 1)
    const finalUrl = candidate.finalUrl === undefined ? undefined : canonicalize(candidate.finalUrl)
    const canonicalUrl = canonicalize(candidate.canonicalUrl ?? candidate.url)
    const redirectChain = (candidate.redirectChain ?? [])
      .map(canonicalize)
      .filter((value) => value.length > 0)
    const contentDigest = candidate.contentDigest?.trim()
    const publishedAt = candidate.publishedAt?.trim()
    const updatedAt = candidate.updatedAt?.trim()
    const freshness =
      computeFreshness(updatedAt, freshnessReferenceTimeMs) ??
      computeFreshness(publishedAt, freshnessReferenceTimeMs)
    working.push({
      candidate,
      originalIndex,
      url,
      domain,
      quality: resolveQuality(candidate.quality),
      provider: candidate.provider?.trim() || 'unknown',
      providerRank,
      canonicalUrl,
      ...(finalUrl === undefined ? {} : { finalUrl }),
      redirectChain,
      ...(contentDigest === undefined || contentDigest.length === 0 ? {} : { contentDigest }),
      ...(publishedAt === undefined || publishedAt.length === 0 ? {} : { publishedAt }),
      ...(updatedAt === undefined || updatedAt.length === 0 ? {} : { updatedAt }),
      ...(freshness === undefined ? {} : { freshness }),
    })
  }

  const groups = buildIndependenceGroups(working)
  const domainCounts = countDomains(working)
  const groupCounts = countGroups(working, groups)
  const preferredDomains = new Set(
    (options.preferredDomains ?? [])
      .map((domain) => normalizeDomain(domain))
      .filter((domain) => domain.length > 0),
  )

  const ranked = working
    .map((source, index) => {
      const group = groups[index] ?? index
      const groupSize = groupCounts.sizes.get(group) ?? 1
      const distinctDomains = groupCounts.domains.get(group)?.size ?? 1
      const sameDomainCount = domainCounts.get(source.domain) ?? 1
      const sourceIndependence = computeIndependence(groupSize, distinctDomains, sameDomainCount)
      const providerRankScore = 1 / Math.max(1, source.providerRank)
      const qualityScore = QUALITY_SCORES[source.quality]
      const providerScore =
        source.candidate.score === undefined
          ? providerRankScore
          : clampScore(source.candidate.score)
      const preferred = preferredDomains.has(source.domain)
      const freshnessAdjustment =
        source.freshness === undefined || freshnessWeight === 0
          ? 0
          : (source.freshness - 0.5) * freshnessWeight
      const score =
        providerRankScore * 0.25 +
        qualityScore * 0.35 +
        sourceIndependence * 0.3 +
        providerScore * 0.1 +
        (preferred ? 0.08 : 0) +
        freshnessAdjustment

      return {
        source,
        sourceIndependence,
        score: roundScore(score),
        group,
        preferred,
        reasons: buildReasons(
          source,
          groupSize,
          distinctDomains,
          sameDomainCount,
          preferred,
          sourceIndependence,
          freshnessWeight,
        ),
      }
    })
    .sort(
      (left, right) =>
        right.score - left.score || left.source.originalIndex - right.source.originalIndex,
    )

  const limited = options.maxResults === undefined ? ranked : ranked.slice(0, options.maxResults)
  return limited.map(({ source, sourceIndependence, score, group, reasons }, rankIndex) => ({
    ...(source.candidate.sourceId === undefined ? {} : { sourceId: source.candidate.sourceId }),
    title: source.candidate.title,
    url: source.url,
    provider: source.provider,
    providerRank: source.providerRank,
    rank: rankIndex + 1,
    domain: source.domain,
    quality: source.quality,
    sourceIndependence,
    sourceIndependenceGroup: `source-group-${group + 1}`,
    score,
    reasons,
    canonicalUrl: source.canonicalUrl,
    ...(source.finalUrl === undefined ? {} : { finalUrl: source.finalUrl }),
    ...(source.redirectChain.length === 0 ? {} : { redirectChain: source.redirectChain }),
    ...(source.contentDigest === undefined ? {} : { contentDigest: source.contentDigest }),
    ...(source.publishedAt === undefined ? {} : { publishedAt: source.publishedAt }),
    ...(source.updatedAt === undefined ? {} : { updatedAt: source.updatedAt }),
    ...(source.freshness === undefined ? {} : { freshness: source.freshness }),
  }))
}

function normalizeSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  try {
    const url = new URL(trimmed)
    url.hash = ''
    url.protocol = url.protocol.toLowerCase()
    url.hostname = url.hostname.toLowerCase()
    if (
      (url.protocol === 'http:' && url.port === '80') ||
      (url.protocol === 'https:' && url.port === '443')
    ) {
      url.port = ''
    }
    const parameters = [...url.searchParams.entries()]
      .filter(([key]) => !TRACKING_PARAMETER_PATTERN.test(key))
      .sort(([leftKey, leftValue], [rightKey, rightValue]) => {
        const keyOrder = leftKey.localeCompare(rightKey)
        return keyOrder !== 0 ? keyOrder : leftValue.localeCompare(rightValue)
      })
    url.search = ''
    for (const [key, value] of parameters) {
      url.searchParams.append(key, value)
    }
    return url.toString()
  } catch {
    const hashIndex = trimmed.indexOf('#')
    return hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed
  }
}

function resolveDomain(provided: string | undefined, url: string): string {
  if (provided?.trim()) {
    return normalizeDomain(provided)
  }
  try {
    return normalizeDomain(new URL(url).hostname)
  } catch {
    return ''
  }
}

function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '')
}

function resolveQuality(quality: SearchSourceQualityInput | undefined): SearchSourceQualityStatus {
  if (quality === undefined) {
    return 'unknown'
  }
  const status = typeof quality === 'string' ? quality : quality.status
  return SEARCH_SOURCE_QUALITY_STATUSES.includes(status) ? status : 'unknown'
}

function normalizeRank(rank: number | undefined, fallback: number): number {
  if (rank === undefined || !Number.isFinite(rank) || rank <= 0) {
    return fallback
  }
  return Math.floor(rank)
}

function clampScore(score: number): number {
  if (!Number.isFinite(score)) {
    return 0
  }
  return Math.min(1, Math.max(0, score))
}

function roundScore(score: number): number {
  return Number(score.toFixed(6))
}

function buildIndependenceGroups(sources: readonly WorkingSource[]): readonly number[] {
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
    const keys = [
      `url:${source.url}`,
      ...(source.canonicalUrl === undefined ? [] : [`canonical:${source.canonicalUrl}`]),
      ...(source.finalUrl === undefined ? [] : [`final:${source.finalUrl}`]),
      ...(source.contentDigest === undefined ? [] : [`digest:${source.contentDigest}`]),
      ...source.redirectChain.map((redirect) => `redirect:${redirect}`),
    ]
    for (const key of keys) {
      const existing = firstByKey.get(key)
      if (existing === undefined) {
        firstByKey.set(key, index)
      } else {
        union(existing, index)
      }
    }
  }

  return sources.map((_, index) => find(index))
}

function countDomains(sources: readonly WorkingSource[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const source of sources) {
    counts.set(source.domain, (counts.get(source.domain) ?? 0) + 1)
  }
  return counts
}

function countGroups(
  sources: readonly WorkingSource[],
  groups: readonly number[],
): {
  readonly sizes: ReadonlyMap<number, number>
  readonly domains: ReadonlyMap<number, ReadonlySet<string>>
} {
  const sizes = new Map<number, number>()
  const domains = new Map<number, Set<string>>()
  for (const [index, group] of groups.entries()) {
    sizes.set(group, (sizes.get(group) ?? 0) + 1)
    const source = sources[index]
    if (source === undefined) continue
    const groupDomains = domains.get(group) ?? new Set<string>()
    groupDomains.add(source.domain)
    domains.set(group, groupDomains)
  }
  return {
    sizes,
    domains,
  }
}

function computeIndependence(
  groupSize: number,
  distinctDomains: number,
  sameDomainCount: number,
): number {
  let independence = 1
  if (groupSize > 1) {
    independence *= 1 / Math.sqrt(groupSize)
  }
  if (distinctDomains > 1) {
    independence *= 0.5
  }
  if (sameDomainCount > 1) {
    independence *= 1 / (1 + 0.1 * (sameDomainCount - 1))
  }
  return Number(Math.max(0.05, independence).toFixed(3))
}

function buildReasons(
  source: WorkingSource,
  groupSize: number,
  distinctDomains: number,
  sameDomainCount: number,
  preferred: boolean,
  independence: number,
  freshnessWeight: number,
): readonly string[] {
  const reasons: string[] = ['provider-rank', `quality-${source.quality}`]
  if (groupSize > 1) {
    reasons.push('mirrored-source')
  }
  if (distinctDomains > 1) {
    reasons.push('cross-domain-mirror')
  }
  if (sameDomainCount > 1) {
    reasons.push('same-domain')
  }
  if (preferred) {
    reasons.push('preferred-domain')
  }
  if (freshnessWeight > 0 && source.freshness !== undefined) {
    reasons.push(source.freshness >= 0.5 ? 'freshness-recent' : 'freshness-old')
  }
  if (independence >= 0.99) {
    reasons.push('independent-source')
  }
  return reasons
}

function computeFreshness(
  timestamp: string | undefined,
  referenceTimeMs: number,
): number | undefined {
  if (timestamp === undefined || timestamp.trim().length === 0) {
    return undefined
  }
  const parsed = Date.parse(timestamp)
  if (!Number.isFinite(parsed)) {
    return undefined
  }
  const ageMs = Math.max(0, referenceTimeMs - parsed)
  const yearMs = 365 * 24 * 60 * 60 * 1000
  return Number(Math.exp(-ageMs / yearMs).toFixed(6))
}
