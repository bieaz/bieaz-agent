export interface BenchCase {
  readonly id: string
  readonly category: string
  readonly difficulty: string
  readonly language: string
  readonly as_of: string | null
  readonly probe_tags: readonly string[]
  readonly question: string
}

export interface BenchGold {
  readonly id: string
  readonly answer: string
  readonly must_include_groups: readonly (readonly string[])[]
  readonly acceptable_variants?: readonly string[]
  readonly must_not_include?: readonly string[]
  readonly sources?: readonly unknown[]
  readonly rubric?: string
  readonly notes?: string
}

export interface AnswerEvaluation {
  readonly caseId: string
  readonly mechanicalPass: boolean
  readonly satisfiedGroupCount: number
  readonly totalGroupCount: number
  readonly missingGroups: readonly (readonly string[])[]
  readonly violations: readonly string[]
}

export interface TokenUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
}

export type RunCaseStatus =
  'completed' | 'failed' | 'cancelled' | 'max-steps-reached' | 'output_error'

export type BenchFailureCategory =
  | 'ok'
  | 'tool-timeout'
  | 'max-steps'
  | 'budget-exhausted'
  | 'tool-failure-limit'
  | 'execution-error'
  | 'output-error'
  | 'answer-mismatch'
  | 'format-error'

export interface RunCaseResult {
  readonly caseId: string
  readonly status: RunCaseStatus
  readonly exitCode: number
  readonly wallTimeMs: number
  readonly answer?: string
  readonly toolCalls?: number
  readonly searchToolCalls?: number
  readonly searchNonEmpty?: boolean
  readonly providerAttempts?: number
  readonly completionReason?: string
  readonly partial?: boolean
  readonly budgetResource?: string
  readonly finalizationTrigger?: string
  readonly tokenUsageStatus?: 'reported' | 'not-reported'
  readonly usage?: TokenUsage
  readonly mechanical?: AnswerEvaluation
  readonly snapshotDate?: string
  readonly runDate?: string
  readonly snapshotDriftRisk?: boolean
  readonly errorCategory?: 'output_error'
  readonly error?: string
  readonly budgetProfile?: string
  readonly tracePath?: string
  readonly traceOriginalPath?: string
  readonly h1TracePath?: string
  readonly h1TraceOriginalPath?: string
  readonly stdoutPath?: string
  readonly stderrPath?: string
}

export interface BenchRunSummary {
  readonly total: number
  readonly completed: number
  readonly failed: number
  readonly cancelled: number
  readonly maxStepsReached: number
  readonly outputErrors: number
  readonly mechanicalPassed: number
  readonly mustNotIncludeViolations: number
  readonly unknownTokenUsage: number
  readonly partialCases: number
  readonly budgetExhaustedCases: number
  readonly budgetResources: Readonly<Record<string, number>>
  readonly finalizationTriggers: Readonly<Record<string, number>>
  readonly snapshotDriftRiskCases: number
  readonly medianWallTimeMs: number | undefined
  readonly medianTotalTokens: number | undefined
  readonly medianInputTokens: number | undefined
  readonly medianOutputTokens: number | undefined
  readonly totalToolCalls: number
  readonly totalProviderAttempts: number
  readonly failureCategories: Readonly<Record<BenchFailureCategory, number>>
  readonly searchToolCalls: number
  readonly searchNonEmptyCases: number
}

export function evaluateAnswer(
  caseId: string,
  answer: string,
  gold: Pick<BenchGold, 'must_include_groups' | 'must_not_include'>,
): AnswerEvaluation {
  const normalized = normalizeMechanicalText(answer)
  const normalizedWithoutParticles = normalized.replace(/的/gu, '')
  const groups = gold.must_include_groups
  const missingGroups = groups.filter(
    (group) =>
      group.length === 0 ||
      !group.some((candidate) => {
        const normalizedCandidate = normalizeMechanicalText(candidate)
        return (
          normalized.includes(normalizedCandidate) ||
          normalizedWithoutParticles.includes(normalizedCandidate.replace(/的/gu, ''))
        )
      }),
  )
  const violations = (gold.must_not_include ?? []).filter((candidate) =>
    normalized.includes(normalizeMechanicalText(candidate)),
  )
  return {
    caseId,
    mechanicalPass: missingGroups.length === 0 && violations.length === 0,
    satisfiedGroupCount: groups.length - missingGroups.length,
    totalGroupCount: groups.length,
    missingGroups,
    violations,
  }
}

export function normalizeMechanicalText(value: string): string {
  let normalized = value.normalize('NFKC').toLowerCase()
  normalized = normalized.replace(/[\u2010-\u2015\u2212]/gu, '-')
  normalized = normalized.replace(
    /(\d{4})\s*(?:年|[./-])\s*(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?/gu,
    (_match, year: string, month: string, day: string) =>
      `${year}-${Number.parseInt(month, 10)}-${Number.parseInt(day, 10)}`,
  )
  return normalized.replace(/\s+/gu, '')
}

export function isSnapshotDriftRisk(
  caseAsOf: string | null,
  snapshotDate: string | undefined,
  runDate: string,
): boolean {
  if (caseAsOf === null || snapshotDate === undefined) {
    return false
  }
  const caseDate = Date.parse(caseAsOf)
  const snapshot = Date.parse(snapshotDate)
  const run = Date.parse(runDate)
  if (!Number.isFinite(caseDate) || !Number.isFinite(snapshot) || !Number.isFinite(run)) {
    return false
  }
  return run > snapshot
}

export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) {
    return undefined
  }
  const sorted = [...values].sort((left, right) => left - right)
  const midpoint = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) {
    return sorted[midpoint]
  }
  const left = sorted[midpoint - 1]
  const right = sorted[midpoint]
  if (left === undefined || right === undefined) {
    return undefined
  }
  return (left + right) / 2
}

export function summarizeRunResults(results: readonly RunCaseResult[]): BenchRunSummary {
  const reportedTotals = numericField(results, (result) =>
    result.tokenUsageStatus === 'reported' ? result.usage?.totalTokens : undefined,
  )
  const reportedInputs = numericField(results, (result) =>
    result.tokenUsageStatus === 'reported' ? result.usage?.inputTokens : undefined,
  )
  const reportedOutputs = numericField(results, (result) =>
    result.tokenUsageStatus === 'reported' ? result.usage?.outputTokens : undefined,
  )

  const failureCategories: Record<BenchFailureCategory, number> = {
    ok: 0,
    'tool-timeout': 0,
    'max-steps': 0,
    'budget-exhausted': 0,
    'tool-failure-limit': 0,
    'execution-error': 0,
    'output-error': 0,
    'answer-mismatch': 0,
    'format-error': 0,
  }
  for (const result of results) {
    failureCategories[classifyBenchFailure(result)]++
  }

  return {
    total: results.length,
    completed: results.filter((result) => result.status === 'completed').length,
    failed: results.filter((result) => result.status === 'failed').length,
    cancelled: results.filter((result) => result.status === 'cancelled').length,
    maxStepsReached: results.filter((result) => result.status === 'max-steps-reached').length,
    outputErrors: results.filter((result) => result.status === 'output_error').length,
    mechanicalPassed: results.filter((result) => result.mechanical?.mechanicalPass === true).length,
    mustNotIncludeViolations: results.reduce(
      (total, result) => total + (result.mechanical?.violations.length ?? 0),
      0,
    ),
    unknownTokenUsage: results.filter((result) => result.tokenUsageStatus !== 'reported').length,
    partialCases: results.filter((result) => result.partial === true).length,
    budgetExhaustedCases: results.filter(
      (result) => classifyBenchFailure(result) === 'budget-exhausted',
    ).length,
    budgetResources: countValues(results.map((result) => result.budgetResource)),
    finalizationTriggers: countValues(results.map((result) => result.finalizationTrigger)),
    snapshotDriftRiskCases: results.filter((result) => result.snapshotDriftRisk === true).length,
    medianWallTimeMs: median(results.map((result) => result.wallTimeMs)),
    medianTotalTokens: median(reportedTotals),
    medianInputTokens: median(reportedInputs),
    medianOutputTokens: median(reportedOutputs),
    totalToolCalls: results.reduce((total, result) => total + (result.toolCalls ?? 0), 0),
    totalProviderAttempts: results.reduce(
      (total, result) => total + (result.providerAttempts ?? 0),
      0,
    ),
    failureCategories,
    searchToolCalls: results.reduce((total, result) => total + (result.searchToolCalls ?? 0), 0),
    searchNonEmptyCases: results.filter((result) => result.searchNonEmpty === true).length,
  }
}

export function classifyBenchFailure(result: RunCaseResult): BenchFailureCategory {
  switch (result.status) {
    case 'output_error':
      return 'output-error'
    case 'max-steps-reached':
      return 'max-steps'
    case 'cancelled':
      return 'execution-error'
    case 'failed':
      return /timeout|timed out/iu.test(result.error ?? '') ? 'tool-timeout' : 'execution-error'
    case 'completed':
      if (result.completionReason === 'tool-failure-limit') return 'tool-failure-limit'
      if (result.completionReason === 'budget-exhausted') {
        return 'budget-exhausted'
      }
      if (result.mechanical?.mechanicalPass === true) {
        return 'ok'
      }
      return (result.mechanical?.violations.length ?? 0) > 0 ? 'format-error' : 'answer-mismatch'
  }
}

function countValues(values: readonly (string | undefined)[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const value of values) {
    if (value === undefined) continue
    counts[value] = (counts[value] ?? 0) + 1
  }
  return counts
}

function numericField(
  results: readonly RunCaseResult[],
  select: (result: RunCaseResult) => number | undefined,
): number[] {
  const values: number[] = []
  for (const result of results) {
    const value = select(result)
    if (value !== undefined && Number.isFinite(value)) {
      values.push(value)
    }
  }
  return values
}
