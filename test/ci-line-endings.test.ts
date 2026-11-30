import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('cross-platform CI line endings', () => {
  it('configures git checkout and prettier to use LF on every platform', () => {
    const prettierConfig = JSON.parse(readFileSync('.prettierrc.json', 'utf8'))
    const gitAttributes = readFileSync('.gitattributes', 'utf8')

    expect(prettierConfig.endOfLine).toBe('lf')
    expect(gitAttributes).toContain('* text=auto eol=lf')
  })
})
