import { describe, expect, it } from 'vitest'
import {
  classifyBenchFailure,
  evaluateAnswer,
  isSnapshotDriftRisk,
  median,
  summarizeRunResults,
} from './evaluate.js'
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

  it('classifies results into the fixed benchmark failure categories', () => {
    const base = { caseId: 'case', exitCode: 0, wallTimeMs: 1 } as const
    const passed = evaluateAnswer('case', 'Lithium 26.15.0', gold)
    const missing = evaluateAnswer('case', 'Lithium', gold)
    const violated = evaluateAnswer('case', 'Lithium 26.15.0 is the wrong LTS', gold)

    expect(classifyBenchFailure({ ...base, status: 'completed', mechanical: passed })).toBe('ok')
    expect(
      classifyBenchFailure({
        ...base,
        status: 'max-steps-reached',
        exitCode: 1,
      }),
    ).toBe('max-steps')
    expect(
      classifyBenchFailure({
        ...base,
        status: 'failed',
        exitCode: 1,
        error: 'tool timed out after 15000ms',
      }),
    ).toBe('tool-timeout')
    expect(
      classifyBenchFailure({
        ...base,
        status: 'failed',
        exitCode: 1,
        error: 'provider unavailable',
      }),
    ).toBe('execution-error')
    expect(
      classifyBenchFailure({
        ...base,
        status: 'completed',
        mechanical: missing,
      }),
    ).toBe('answer-mismatch')
    expect(
      classifyBenchFailure({
        ...base,
        status: 'completed',
        mechanical: violated,
      }),
    ).toBe('format-error')
    expect(classifyBenchFailure({ ...base, status: 'output_error', exitCode: 1 })).toBe(
      'output-error',
    )
    expect(classifyBenchFailure({ ...base, status: 'cancelled', exitCode: 1 })).toBe(
      'execution-error',
    )
  })

  it('aggregates every failure category and search coverage without changing result status', () => {
    const passed = evaluateAnswer('ok', 'Lithium 26.15.0', gold)
    const missing = evaluateAnswer('missing', 'Lithium', gold)
    const violated = evaluateAnswer('violated', 'Lithium 26.15.0 is the wrong LTS', gold)
    const results: RunCaseResult[] = [
      {
        caseId: 'ok',
        status: 'completed',
        exitCode: 0,
        wallTimeMs: 1,
        mechanical: passed,
        searchToolCalls: 2,
        searchNonEmpty: true,
      },
      {
        caseId: 'timeout',
        status: 'failed',
        exitCode: 1,
        wallTimeMs: 1,
        error: 'search timeout',
        searchToolCalls: 1,
        searchNonEmpty: true,
      },
      {
        caseId: 'steps',
        status: 'max-steps-reached',
        exitCode: 1,
        wallTimeMs: 1,
      },
      {
        caseId: 'execution',
        status: 'failed',
        exitCode: 1,
        wallTimeMs: 1,
        error: 'provider unavailable',
      },
      {
        caseId: 'output',
        status: 'output_error',
        exitCode: 1,
        wallTimeMs: 1,
        errorCategory: 'output_error',
      },
      {
        caseId: 'missing',
        status: 'completed',
        exitCode: 0,
        wallTimeMs: 1,
        mechanical: missing,
      },
      {
        caseId: 'violated',
        status: 'completed',
        exitCode: 0,
        wallTimeMs: 1,
        mechanical: violated,
      },
    ]

    expect(summarizeRunResults(results)).toMatchObject({
      failureCategories: {
        ok: 1,
        'tool-timeout': 1,
        'max-steps': 1,
        'execution-error': 1,
        'output-error': 1,
        'answer-mismatch': 1,
        'format-error': 1,
      },
      searchToolCalls: 3,
      searchNonEmptyCases: 2,
      completed: 3,
      failed: 2,
    })
  })
})

describe('H5 partial and budget classification', () => {
  it('classifies partial budget exhaustion separately from answer mismatch', () => {
    const result = {
      caseId: 'partial-budget',
      status: 'completed',
      exitCode: 0,
      wallTimeMs: 10,
      completionReason: 'budget-exhausted',
      partial: true,
      budgetResource: 'maxContextTokens',
      finalizationTrigger: 'budget-exhausted',
      mechanical: evaluateAnswer('partial-budget', 'Lithium', gold),
    } as unknown as RunCaseResult

    expect(classifyBenchFailure(result)).toBe('budget-exhausted')
    expect(summarizeRunResults([result])).toMatchObject({
      partialCases: 1,
      budgetExhaustedCases: 1,
      failureCategories: {
        'budget-exhausted': 1,
        'answer-mismatch': 0,
      },
      budgetResources: {
        maxContextTokens: 1,
      },
      finalizationTriggers: {
        'budget-exhausted': 1,
      },
    })
  })
})

describe('H5 tool failure classification', () => {
  it('classifies tool-failure-limit separately from answer mismatch', () => {
    const result = {
      caseId: 'tool-failure',
      status: 'completed',
      exitCode: 0,
      wallTimeMs: 10,
      completionReason: 'tool-failure-limit',
      partial: true,
      finalizationTrigger: 'tool-failure-limit',
      mechanical: evaluateAnswer('tool-failure', 'Lithium', gold),
    } as unknown as RunCaseResult

    expect(classifyBenchFailure(result)).toBe('tool-failure-limit')
    expect(summarizeRunResults([result])).toMatchObject({
      failureCategories: {
        'tool-failure-limit': 1,
      },
    })
  })
})

describe('H5 R3 max steps attribution', () => {
  it('keeps max-steps partial separate from budget exhaustion', () => {
    const result = {
      caseId: 'max-steps-partial',
      status: 'completed',
      exitCode: 0,
      wallTimeMs: 10,
      completionReason: 'max-steps-reached',
      partial: true,
      finalizationTrigger: 'max-steps-reached',
      mechanical: evaluateAnswer('max-steps-partial', 'Lithium', gold),
    } as unknown as RunCaseResult

    expect(classifyBenchFailure(result)).toBe('answer-mismatch')
    expect(summarizeRunResults([result])).toMatchObject({
      partialCases: 1,
      budgetExhaustedCases: 0,
      finalizationTriggers: {
        'max-steps-reached': 1,
      },
    })
  })
})
