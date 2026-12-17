export type RetrievalBudgetResource =
  | 'maxSearches'
  | 'maxFetches'
  | 'maxContextBytes'
  | 'maxContextTokens'
  | 'maxRetrievalRounds'
  | 'maxWallTimeMs'

export interface RetrievalBudgetLimits {
  readonly maxSearches: number
  readonly maxFetches: number
  readonly maxContextBytes: number
  readonly maxContextTokens: number
  readonly maxRetrievalRounds: number
  readonly maxWallTimeMs: number
}

export interface RetrievalBudgetUsage {
  readonly searches: number
  readonly fetches: number
  readonly contextBytes: number
  readonly contextTokens: number
  readonly retrievalRounds: number
  readonly elapsedMs: number
}

export interface RetrievalBudgetState {
  readonly limits: RetrievalBudgetLimits
  readonly used: RetrievalBudgetUsage
}

export interface RetrievalDiscovery {
  readonly newQueries: readonly string[]
  readonly newUrls: readonly string[]
}

export interface RetrievalPolicyInput {
  readonly providerSignal: 'continue' | 'finish'
  readonly evidenceAvailable: boolean
  readonly afterToolResult: boolean
  readonly discovery: RetrievalDiscovery
  readonly budget: RetrievalBudgetState
}

export type RetrievalPolicyDecision =
  | {
      readonly action: 'continue'
      readonly phase: 'search' | 'fetch'
      readonly reason: 'follow-up-discovered'
      readonly nextRound: number
      readonly partial: false
    }
  | {
      readonly action: 'finish'
      readonly reason: 'provider-finished' | 'no-new-evidence'
      readonly partial: false
    }
  | {
      readonly action: 'force-finalize'
      readonly reason: 'budget-exhausted' | 'round-limit'
      readonly resource: RetrievalBudgetResource
      readonly partial: true
    }

export function decideRetrievalAction(input: RetrievalPolicyInput): RetrievalPolicyDecision {
  validateBudgetState(input.budget)

  if (input.providerSignal === 'finish' && input.evidenceAvailable) {
    return {
      action: 'finish',
      reason: 'provider-finished',
      partial: false,
    }
  }

  if (input.afterToolResult) {
    const exhausted = firstExhaustedResource(input.budget)
    if (exhausted !== undefined) {
      return {
        action: 'force-finalize',
        reason: 'budget-exhausted',
        resource: exhausted,
        partial: true,
      }
    }
  }

  const hasNewQueries = input.discovery.newQueries.some((query) => query.trim().length > 0)
  const hasNewUrls = input.discovery.newUrls.some((url) => url.trim().length > 0)
  if (!hasNewQueries && !hasNewUrls) {
    return {
      action: 'finish',
      reason: 'no-new-evidence',
      partial: false,
    }
  }

  if (input.budget.used.retrievalRounds >= input.budget.limits.maxRetrievalRounds) {
    return {
      action: 'force-finalize',
      reason: 'round-limit',
      resource: 'maxRetrievalRounds',
      partial: true,
    }
  }

  if (hasNewQueries) {
    return {
      action: 'continue',
      phase: 'search',
      reason: 'follow-up-discovered',
      nextRound: input.budget.used.retrievalRounds + 1,
      partial: false,
    }
  }

  return {
    action: 'continue',
    phase: 'fetch',
    reason: 'follow-up-discovered',
    nextRound: input.budget.used.retrievalRounds + 1,
    partial: false,
  }
}

function firstExhaustedResource(budget: RetrievalBudgetState): RetrievalBudgetResource | undefined {
  const { limits, used } = budget
  if (used.elapsedMs >= limits.maxWallTimeMs) return 'maxWallTimeMs'
  if (used.searches >= limits.maxSearches) return 'maxSearches'
  if (used.fetches >= limits.maxFetches) return 'maxFetches'
  if (used.contextBytes >= limits.maxContextBytes) return 'maxContextBytes'
  if (used.contextTokens >= limits.maxContextTokens) return 'maxContextTokens'
  return undefined
}

function validateBudgetState(budget: RetrievalBudgetState): void {
  for (const [name, value] of Object.entries(budget.limits)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative finite number`)
    }
  }
  for (const [name, value] of Object.entries(budget.used)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} usage must be a non-negative finite number`)
    }
  }
}
