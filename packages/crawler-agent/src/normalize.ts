import { CrawlerPolicyError } from './errors.js'

export function normalizeCrawlUrl(rawUrl: string, baseUrl?: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new CrawlerPolicyError('invalid-url', 'URL must not be blank')
  }

  let url: URL
  try {
    url = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed)
  } catch (cause) {
    throw new CrawlerPolicyError('invalid-url', `invalid URL: ${trimmed}`, { cause })
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CrawlerPolicyError('invalid-url', `unsupported URL protocol: ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new CrawlerPolicyError('invalid-url', 'URL credentials are not allowed')
  }

  url.hash = ''
  return url.toString()
}
