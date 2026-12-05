import { describe, expect, it } from 'vitest'
import { assertSafeUrl, isBlockedIp } from '../src/security.js'

describe('IP blocking', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.1.1',
    '0.0.0.0',
    '::1',
    'fc00::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows public %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false)
  })
})

describe('safe URL', () => {
  it('rejects unsupported protocols', async () => {
    await expect(
      assertSafeUrl(new URL('file:///etc/passwd'), async () => [
        { address: '127.0.0.1', family: 4 },
      ]),
    ).rejects.toThrow('unsupported URL protocol: file:')
  })

  it('rejects private DNS results', async () => {
    await expect(
      assertSafeUrl(new URL('https://example.com'), async () => [
        { address: '192.168.1.1', family: 4 },
      ]),
    ).rejects.toThrow('blocked URL')
  })

  it('allows public DNS results', async () => {
    await expect(
      assertSafeUrl(new URL('https://example.com'), async () => [
        { address: '93.184.216.34', family: 4 },
      ]),
    ).resolves.toBeUndefined()
  })
})
