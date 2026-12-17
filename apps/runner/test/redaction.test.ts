import { describe, expect, it } from 'vitest'
import { sanitizeText, sanitizeValue, truncateUtf8 } from '../src/redaction.js'

describe('Runner redaction', () => {
  it('removes the temporary API key and signed URL query strings from trace text', () => {
    const text =
      'token=temporary-secret see https://example.org/file.png?X-Amz-Signature=abc%2Fdef&X-Amz-Expires=60'

    const sanitized = sanitizeText(text, 'temporary-secret')

    expect(sanitized).not.toContain('temporary-secret')
    expect(sanitized).not.toContain('X-Amz-Signature')
    expect(sanitized).toContain('https://example.org/file.png?[REDACTED]')
  })

  it('keeps only attachment labels instead of signed attachment links', () => {
    const text =
      '核对附件。\n![附件 1](https://example.org/invoice.png?X-Amz-Signature=abc)\n[附件 2](https://example.org/items.csv?token=temporary-secret)'

    const sanitized = sanitizeText(text, 'temporary-secret')

    expect(sanitized).toBe('核对附件。\n[附件 1]\n[附件 2]')
  })

  it('recursively sanitizes tool arguments and results', () => {
    const value = {
      arguments: { url: 'https://example.org/a.txt?token=temporary-secret' },
      result: 'Authorization: Bearer temporary-secret',
    }

    expect(sanitizeValue(value, 'temporary-secret')).toEqual({
      arguments: { url: 'https://example.org/a.txt?[REDACTED]' },
      result: 'Authorization: Bearer [REDACTED]',
    })
  })

  it('truncates UTF-8 text without producing replacement characters', () => {
    const truncated = truncateUtf8('ab中文cd', 8)

    expect(Buffer.byteLength(truncated, 'utf8')).toBeLessThanOrEqual(8)
    expect(truncated).not.toContain('\uFFFD')
  })
})
