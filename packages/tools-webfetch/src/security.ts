import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { WebFetchError } from './errors.js'

export const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

export interface ResolvedAddress {
  readonly address: string
  readonly family: number
}

export type ResolveHostname = (hostname: string) => Promise<readonly ResolvedAddress[]>

const BLOCKED_IPV4 = createBlockedIpv4List()
const BLOCKED_IPV6 = createBlockedIpv6List()

export async function assertSafeUrl(url: URL, resolveHostname: ResolveHostname): Promise<void> {
  await resolveSafeAddresses(url, resolveHostname)
}

export async function resolveSafeAddresses(
  url: URL,
  resolveHostname: ResolveHostname,
): Promise<readonly ResolvedAddress[]> {
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new WebFetchError('invalid-url', `unsupported URL protocol: ${url.protocol}`)
  }
  const hostname = stripIpv6Brackets(url.hostname)
  const addresses = await resolveHostname(hostname)
  if (addresses.length === 0) {
    throw new WebFetchError(
      'unsafe-address',
      `DNS resolution returned no addresses for ${hostname}`,
    )
  }
  for (const { address } of addresses) {
    if (isBlockedIp(address)) {
      throw new WebFetchError(
        'unsafe-address',
        `blocked URL: ${hostname} resolves to non-public address ${address}`,
      )
    }
  }
  return addresses
}

export async function resolveSafeAddress(
  url: URL,
  resolveHostname: ResolveHostname,
): Promise<ResolvedAddress> {
  const addresses = await resolveSafeAddresses(url, resolveHostname)
  const address = addresses[0]
  if (!address) {
    throw new WebFetchError(
      'unsafe-address',
      `DNS resolution returned no addresses for ${url.hostname}`,
    )
  }
  return address
}

export function defaultResolveHostname(hostname: string): Promise<readonly ResolvedAddress[]> {
  return lookup(hostname, { all: true })
}

export function isBlockedIp(address: string): boolean {
  const normalized = address.toLowerCase()
  const family = isIP(normalized)
  if (family === 4) return BLOCKED_IPV4.check(normalized, 'ipv4')
  if (family === 6) return BLOCKED_IPV6.check(normalized, 'ipv6')
  return true
}

function createBlockedIpv4List(): BlockList {
  const list = new BlockList()
  const ranges: ReadonlyArray<readonly [string, number]> = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ]
  for (const [network, prefix] of ranges) {
    list.addSubnet(network, prefix, 'ipv4')
  }
  return list
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function createBlockedIpv6List(): BlockList {
  const list = new BlockList()
  const ranges: ReadonlyArray<readonly [string, number]> = [
    ['::', 96],
    ['::ffff:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001::', 32],
    ['2001:2::', 48],
    ['2001:10::', 28],
    ['2001:20::', 28],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['3fff::', 20],
    ['5f00::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8],
  ]
  for (const [network, prefix] of ranges) {
    list.addSubnet(network, prefix, 'ipv6')
  }
  return list
}
