import { describe, expect, it, vi } from 'vitest'
import {
  assertSafeUrl,
  isBlockedIp,
  resolveSafeAddress,
  resolveSafeAddresses,
} from '../src/security.js'
import { WebFetchError } from '../src/errors.js'

describe('IP blocking', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.1.1',
    '0.0.0.0',
    '192.0.0.1',
    '192.88.99.1',
    '198.18.0.1',
    '::',
    '::1',
    '64:ff9b::1',
    '100::1',
    '2001::1',
    '2001:2::1',
    '2001:10::1',
    '2001:20::1',
    '2002::1',
    '3fff::1',
    '5f00::1',
    'fc00::1',
    'fd00::1',
    'fe80::1',
    'fec0::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '0:0:0:0:0:ffff:7f00:1',
    '::127.0.0.1',
    '100.64.0.1',
    '100.127.255.254',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
    '192.0.2.1',
    '198.51.100.1',
    '203.0.113.1',
    'ff02::1',
    '2001:db8::1',
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows public %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false)
  })
})

describe('safe URL', () => {
  it('rejects unsupported protocols', async () => {
    const error = await captureError(
      assertSafeUrl(new URL('file:///etc/passwd'), async () => [
        { address: '127.0.0.1', family: 4 },
      ]),
    )
    expect(error).toMatchObject({
      code: 'invalid-url',
      message: 'unsupported URL protocol: file:',
    })
  })

  it('rejects private DNS results', async () => {
    const error = await captureError(
      assertSafeUrl(new URL('https://example.com'), async () => [
        { address: '192.168.1.1', family: 4 },
      ]),
    )
    expect(error).toMatchObject({ code: 'unsafe-address' })
  })

  it('allows public DNS results', async () => {
    await expect(
      assertSafeUrl(new URL('https://example.com'), async () => [
        { address: '93.184.216.34', family: 4 },
      ]),
    ).resolves.toBeUndefined()
  })
})

describe('safe address resolution', () => {
  it('resolves all addresses exactly once and returns the validated list', async () => {
    const resolveHostname = vi.fn().mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ])

    await expect(
      resolveSafeAddresses(new URL('https://example.com'), resolveHostname),
    ).resolves.toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ])
    expect(resolveHostname).toHaveBeenCalledTimes(1)
    expect(resolveHostname).toHaveBeenCalledWith('example.com')
  })

  it('rejects when any resolved address is blocked', async () => {
    const resolveHostname = vi.fn().mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '100.64.0.1', family: 4 },
    ])

    await expect(
      resolveSafeAddresses(new URL('https://example.com'), resolveHostname),
    ).rejects.toThrow('blocked URL')
  })

  it('rejects an empty DNS result', async () => {
    const error = await captureError(
      resolveSafeAddresses(new URL('https://example.com'), async () => []),
    )
    expect(error).toMatchObject({
      code: 'unsafe-address',
      message: 'DNS resolution returned no addresses for example.com',
    })
  })

  it('removes brackets before resolving an IPv6 URL literal', async () => {
    const resolveHostname = vi
      .fn()
      .mockResolvedValue([{ address: '2606:4700:4700::1111', family: 6 }])

    await expect(
      resolveSafeAddress(new URL('https://[2606:4700:4700::1111]/'), resolveHostname),
    ).resolves.toEqual({ address: '2606:4700:4700::1111', family: 6 })
    expect(resolveHostname).toHaveBeenCalledWith('2606:4700:4700::1111')
  })

  it('selects a single validated address for a pinned connection', async () => {
    const resolveHostname = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }])

    await expect(
      resolveSafeAddress(new URL('https://example.com'), resolveHostname),
    ).resolves.toEqual({ address: '93.184.216.34', family: 4 })
    expect(resolveHostname).toHaveBeenCalledTimes(1)
  })
})

async function captureError(promise: Promise<unknown>): Promise<WebFetchError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof WebFetchError) {
      return error
    }
    throw error
  }
  throw new Error('expected operation to reject')
}
