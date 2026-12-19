import { describe, expect, it } from 'vitest'
import { estimateSerializedTokens, estimateTextTokens, fitTextToTokenBudget } from '../src/index.js'

describe('token estimation', () => {
  it('estimates ASCII and non-ASCII text conservatively', () => {
    expect(estimateTextTokens('abcd'.repeat(25))).toBe(25)
    expect(estimateTextTokens('中文'.repeat(100))).toBe(200)
    expect(estimateTextTokens('ab中文')).toBe(3)
    expect(estimateTextTokens('😀')).toBe(1)
  })

  it('estimates serialized values by their JSON representation', () => {
    const value = { title: '中文', count: 2 }
    expect(estimateSerializedTokens(value)).toBe(estimateTextTokens(JSON.stringify(value)))
  })

  it('fits text to both byte and estimated-token budgets at UTF-8 boundaries', () => {
    const ascii = fitTextToTokenBudget('x'.repeat(100), { maxEstimatedTokens: 10 })
    expect(ascii).toEqual({
      text: 'x'.repeat(40),
      bytes: 40,
      estimatedTokens: 10,
      truncated: true,
    })

    const chinese = fitTextToTokenBudget('中文测试内容', { maxEstimatedTokens: 3 })
    expect(chinese.text).toBe('中文测')
    expect(chinese.bytes).toBe(9)
    expect(chinese.estimatedTokens).toBe(3)
    expect(chinese.truncated).toBe(true)

    const bytesLimited = fitTextToTokenBudget('中文', { maxBytes: 5 })
    expect(bytesLimited.text).toBe('中')
    expect(bytesLimited.bytes).toBe(3)
    expect(bytesLimited.truncated).toBe(true)

    expect(fitTextToTokenBudget('中', { maxBytes: 3, maxEstimatedTokens: 1 })).toEqual({
      text: '中',
      bytes: 3,
      estimatedTokens: 1,
      truncated: false,
    })
  })
})
