import { describe, expect, it } from 'vitest'
import { parseRunnerSamplingEnv } from '../src/sampling.js'

describe('Runner sampling environment', () => {
  it('parses model and explicit sampling parameters with zero preserved', () => {
    expect(
      parseRunnerSamplingEnv({
        DEEPSEEK_MODEL: 'custom-model',
        CRAWLER_AGENT_TEMPERATURE: '0',
        CRAWLER_AGENT_TOP_P: '0.85',
        CRAWLER_AGENT_SEED: '42',
      }),
    ).toEqual({
      model: 'custom-model',
      temperature: 0,
      topP: 0.85,
      seed: 42,
    })
  })

  it('uses defaults and omits unset sampling parameters', () => {
    expect(parseRunnerSamplingEnv({})).toEqual({ model: 'deepseek-chat' })
  })

  it('rejects invalid explicit sampling values', () => {
    expect(() => parseRunnerSamplingEnv({ CRAWLER_AGENT_TEMPERATURE: 'hot' })).toThrow(
      /CRAWLER_AGENT_TEMPERATURE/,
    )
    expect(() => parseRunnerSamplingEnv({ CRAWLER_AGENT_TOP_P: '2' })).toThrow(
      /CRAWLER_AGENT_TOP_P/,
    )
    expect(() => parseRunnerSamplingEnv({ CRAWLER_AGENT_SEED: '1.5' })).toThrow(
      /CRAWLER_AGENT_SEED/,
    )
  })
})
