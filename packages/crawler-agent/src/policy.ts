import { CrawlerScopeError, CrawlerTaskError } from './errors.js'
import { normalizeCrawlUrl } from './normalize.js'
import type { CrawlScope, CrawlerPolicy } from './types.js'

export const DEFAULT_CRAWLER_POLICY: CrawlerPolicy = Object.freeze({
  scope: { type: 'origin' },
  maxPages: 5,
  maxDepth: 1,
  minIntervalMs: 500,
  maxRetries: 1,
  requestTimeoutMs: 5000,
  maxDurationMs: 30000,
  maxContentCharsPerPage: 1000,
  maxRedirects: 5,
} satisfies CrawlerPolicy)

export function resolveCrawlerPolicy(overrides: Partial<CrawlerPolicy> = {}): CrawlerPolicy {
  const policy: CrawlerPolicy = {
    ...DEFAULT_CRAWLER_POLICY,
    ...overrides,
    scope: normalizeScope(overrides.scope ?? DEFAULT_CRAWLER_POLICY.scope),
  }
  validatePolicy(policy)
  return policy
}

export function isUrlInScope(
  url: URL,
  policy: Pick<CrawlerPolicy, 'scope'>,
  seedUrls: readonly string[],
): boolean {
  const seeds = seedUrls.map((seed) => new URL(normalizeCrawlUrl(seed)))
  switch (policy.scope.type) {
    case 'origin': {
      const origins = new Set(seeds.map((seed) => seed.origin))
      return origins.has(url.origin)
    }
    case 'host': {
      const hosts = new Set(seeds.map((seed) => seed.hostname.toLowerCase()))
      return hosts.has(url.hostname.toLowerCase())
    }
    case 'allowlist': {
      const hosts = new Set(policy.scope.hosts.map(normalizeHostname))
      return hosts.has(url.hostname.toLowerCase())
    }
  }
}

export function assertUrlInScope(
  url: URL,
  policy: Pick<CrawlerPolicy, 'scope'>,
  seedUrls: readonly string[],
): void {
  if (url.username || url.password) {
    throw new CrawlerScopeError('URL credentials are not allowed')
  }
  if (!isUrlInScope(url, policy, seedUrls)) {
    throw new CrawlerScopeError(`URL is outside crawl scope: ${url.toString()}`)
  }
}

function normalizeScope(scope: CrawlScope): CrawlScope {
  switch (scope.type) {
    case 'origin':
    case 'host':
      return scope
    case 'allowlist': {
      const hosts = [...new Set(scope.hosts.map(normalizeHostname))]
      if (hosts.length === 0) {
        throw new CrawlerTaskError('allowlist scope must contain at least one host')
      }
      return { type: 'allowlist', hosts }
    }
  }
}

function normalizeHostname(host: string): string {
  const trimmed = host.trim().toLowerCase()
  if (!trimmed) {
    throw new CrawlerTaskError('allowlist host must not be blank')
  }
  let parsed: URL
  try {
    parsed = new URL(`https://${trimmed}`)
  } catch (cause) {
    throw new CrawlerTaskError(`invalid allowlist host: ${host}`, { cause })
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.port) {
    throw new CrawlerTaskError(`invalid allowlist host: ${host}`)
  }
  return parsed.hostname.toLowerCase()
}

function validatePolicy(policy: CrawlerPolicy): void {
  if (policy.maxRedirects !== undefined) {
    assertInteger('maxRedirects', policy.maxRedirects, 0)
  }
  assertInteger('maxPages', policy.maxPages, 1)
  assertInteger('maxDepth', policy.maxDepth, 0)
  assertInteger('minIntervalMs', policy.minIntervalMs, 0)
  assertInteger('maxRetries', policy.maxRetries, 0)
  assertInteger('requestTimeoutMs', policy.requestTimeoutMs, 1)
  assertInteger('maxDurationMs', policy.maxDurationMs, 1)
  assertInteger('maxContentCharsPerPage', policy.maxContentCharsPerPage, 1)
}

function assertInteger(name: string, value: number, minimum: number): void {
  if (!Number.isInteger(value) || value < minimum) {
    throw new CrawlerTaskError(`${name} must be an integer >= ${minimum}`)
  }
}
