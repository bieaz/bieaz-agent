import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

export async function assertSafeUrl(
  url: URL,
  resolveHostname: (hostname: string) => Promise<readonly { address: string; family: number }[]>,
): Promise<void> {
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error(`unsupported URL protocol: ${url.protocol}`)
  }
  const addresses = await resolveHostname(url.hostname)
  if (addresses.length === 0) {
    throw new Error(`DNS resolution returned no addresses for ${url.hostname}`)
  }
  for (const { address } of addresses) {
    if (isBlockedIp(address)) {
      throw new Error(
        `blocked URL: ${url.hostname} resolves to private or local address ${address}`,
      )
    }
  }
}

export function defaultResolveHostname(
  hostname: string,
): Promise<readonly { address: string; family: number }[]> {
  return lookup(hostname, { all: true })
}

export function isBlockedIp(address: string): boolean {
  const normalized = normalizeIp(address)
  const family = isIP(normalized)
  if (family === 4) return isBlockedIPv4(normalized)
  if (family === 6) return isBlockedIPv6(normalized)
  return true
}

function normalizeIp(address: string): string {
  const lower = address.toLowerCase()
  if (lower.startsWith('::ffff:')) {
    return lower.slice('::ffff:'.length)
  }
  return lower
}

function isBlockedIPv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  const first = parts[0]
  const second = parts[1]
  if (first === undefined || second === undefined) return true
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254)
  )
}

function isBlockedIPv6(address: string): boolean {
  const lower = address.toLowerCase()
  if (lower === '::1' || lower === '::') return true
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true
  if (
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  ) {
    return true
  }
  return false
}
