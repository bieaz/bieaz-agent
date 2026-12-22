import { describe, expect, it } from 'vitest'
import { evaluateAnswer, isSnapshotDriftRisk, median, summarizeRunResults } from './evaluate.js'
import type { RunCaseResult } from './evaluate.js'

const gold = {
  must_include_groups: [
    ['Lithium', 'lithium'],
    ['v26.15.0', '26.15.0'],
  ],
  must_not_include: ['wrong LTS', 'false codename'],
}

describe('local benchmark evaluation', () => {
  it('requires every must-include group and any matching alias', () => {
    expect(evaluateAnswer('h2-v1-01', 'LITHIUM 26.15.0', gold)).toMatchObject({
      mechanicalPass: true,
      satisfiedGroupCount: 2,
      totalGroupCount: 2,
      missingGroups: [],
      violations: [],
    })
    expect(evaluateAnswer('h2-v1-01', 'Lithium', gold)).toMatchObject({
      mechanicalPass: false,
      satisfiedGroupCount: 1,
      totalGroupCount: 2,
      missingGroups: [['v26.15.0', '26.15.0']],
    })
  })

  it('fails mechanically on any must-not-include violation', () => {
    expect(evaluateAnswer('h2-v1-01', 'Lithium 26.15.0 is the wrong LTS', gold)).toMatchObject({
      mechanicalPass: false,
      satisfiedGroupCount: 2,
      violations: ['wrong LTS'],
    })
  })

  it('normalizes date whitespace, full-width characters, and Chinese particles', () => {
    const localizedGold = {
      must_include_groups: [['2006-07-24', '2006年7月24日'], ['可接受协议']],
      must_not_include: [],
    }

    expect(
      evaluateAnswer('date-normalization', '2006 年 7 月 24 日，服务器可接受的协议', localizedGold),
    ).toMatchObject({ mechanicalPass: true })
    expect(
      evaluateAnswer('full-width-normalization', '２００６／０７／２４ 可接受协议', localizedGold),
    ).toMatchObject({ mechanicalPass: true })
    expect(
      evaluateAnswer('wrong-date', '2006 年 7 月 25 日 可接受协议', localizedGold),
    ).toMatchObject({ mechanicalPass: false })
  })

  it('flags time-sensitive cases when the run date is after the dataset snapshot', () => {
    expect(isSnapshotDriftRisk('2026-12-19', '2026-12-19', '2026-12-22')).toBe(true)
    expect(isSnapshotDriftRisk('2026-12-19', '2026-12-19', '2026-12-19')).toBe(false)
    expect(isSnapshotDriftRisk(null, '2026-12-19', '2026-12-22')).toBe(false)
    expect(isSnapshotDriftRisk('2026-12-19', undefined, '2026-12-22')).toBe(false)

    const summary = summarizeRunResults([
      {
        caseId: 'time-sensitive',
        status: 'completed',
        exitCode: 0,
        wallTimeMs: 1,
        tokenUsageStatus: 'reported',
        snapshotDriftRisk: true,
      },
    ])
    expect(summary.snapshotDriftRiskCases).toBe(1)
  })

  it('computes medians deterministically and ignores missing values', () => {
    expect(median([])).toBeUndefined()
    expect(median([10])).toBe(10)
    expect(median([100, 300])).toBe(200)
    expect(median([100, 200, 300])).toBe(200)
  })

  it('summarizes completed, failed, unknown-usage, and tool metrics', () => {
    const results: RunCaseResult[] = [
      {
        caseId: 'c1',
        status: 'completed',
        exitCode: 0,
        wallTimeMs: 100,
        toolCalls: 1,
        providerAttempts: 2,
        tokenUsageStatus: 'reported',
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        mechanical: evaluateAnswer('c1', 'Lithium 26.15.0', gold),
      },
      {
        caseId: 'c2',
        status: 'failed',
        exitCode: 1,
        wallTimeMs: 300,
        toolCalls: 0,
        providerAttempts: 1,
        tokenUsageStatus: 'not-reported',
        mechanical: evaluateAnswer('c2', 'unknown', gold),
      },
      {
        caseId: 'c3',
        status: 'output_error',
        exitCode: 1,
        wallTimeMs: 200,
        tokenUsageStatus: 'not-reported',
        errorCategory: 'output_error',
      },
    ]

    expect(summarizeRunResults(results)).toMatchObject({
      total: 3,
      completed: 1,
      failed: 1,
      outputErrors: 1,
      mechanicalPassed: 1,
      mustNotIncludeViolations: 0,
      unknownTokenUsage: 2,
      medianWallTimeMs: 200,
      medianTotalTokens: 15,
      totalToolCalls: 1,
      totalProviderAttempts: 3,
    })
  })
})
