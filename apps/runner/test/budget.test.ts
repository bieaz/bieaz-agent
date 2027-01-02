import { describe, expect, it } from 'vitest'
import { parseRunnerBudgetEnv } from '../src/budget.js'

describe('Runner budget environment', () => {
  it('defaults to balanced and parses explicit runtime limits', () => {
    expect(parseRunnerBudgetEnv({})).toEqual({ budgetProfile: 'balanced' })
    expect(
      parseRunnerBudgetEnv({
        CRAWLER_AGENT_BUDGET_PROFILE: 'high-recall',
        CRAWLER_AGENT_MAX_STEPS: '16',
        CRAWLER_AGENT_TOOL_TIMEOUT_MS: '25000',
      }),
    ).toEqual({
      budgetProfile: 'high-recall',
      maxSteps: 16,
      toolTimeoutMs: 25_000,
    })
  })

  it('rejects invalid profile, step, and timeout values with explicit errors', () => {
    expect(() => parseRunnerBudgetEnv({ CRAWLER_AGENT_BUDGET_PROFILE: 'turbo' })).toThrow(
      /CRAWLER_AGENT_BUDGET_PROFILE/,
    )
    expect(() => parseRunnerBudgetEnv({ CRAWLER_AGENT_MAX_STEPS: '0' })).toThrow(
      /CRAWLER_AGENT_MAX_STEPS/,
    )
    expect(() => parseRunnerBudgetEnv({ CRAWLER_AGENT_MAX_STEPS: '1.5' })).toThrow(
      /CRAWLER_AGENT_MAX_STEPS/,
    )
    expect(() => parseRunnerBudgetEnv({ CRAWLER_AGENT_TOOL_TIMEOUT_MS: '-1' })).toThrow(
      /CRAWLER_AGENT_TOOL_TIMEOUT_MS/,
    )
  })
})

describe('H5 Runner tool name environment', () => {
  it('parses and deduplicates CRAWLER_AGENT_TOOL_NAMES', () => {
    expect(
      parseRunnerBudgetEnv({
        CRAWLER_AGENT_TOOL_NAMES: 'websearch, fetch_page,websearch,extract_content',
      }),
    ).toEqual({
      budgetProfile: 'balanced',
      toolNames: ['websearch', 'fetch_page', 'extract_content'],
    })
  })
})
