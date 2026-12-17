import { describe, expect, it } from 'vitest'
import { decideRetrievalAction } from '../src/agent/retrieval-policy.js'
import type { RetrievalBudgetState } from '../src/agent/retrieval-policy.js'

const limits = {
  maxSearches: 4,
  maxFetches: 4,
  maxContextBytes: 20_000,
  maxContextTokens: 5_000,
  maxRetrievalRounds: 3,
  maxWallTimeMs: 30_000,
} as const

function budget(overrides: Partial<RetrievalBudgetState['used']> = {}): RetrievalBudgetState {
  return {
    limits,
    used: {
      searches: 1,
      fetches: 1,
      contextBytes: 1_000,
      contextTokens: 250,
      retrievalRounds: 1,
      elapsedMs: 1_000,
      ...overrides,
    },
  }
}

describe('retrieval policy', () => {
  it('finishes early when the provider has a finish signal and evidence is available', () => {
    expect(
      decideRetrievalAction({
        providerSignal: 'finish',
        evidenceAvailable: true,
        afterToolResult: true,
        discovery: { newQueries: ['extra'], newUrls: ['https://example.com/next'] },
        budget: budget(),
      }),
    ).toEqual({
      action: 'finish',
      reason: 'provider-finished',
      partial: false,
    })
  })

  it('allows one bounded follow-up search when a new query is discovered', () => {
    expect(
      decideRetrievalAction({
        providerSignal: 'continue',
        evidenceAvailable: true,
        afterToolResult: true,
        discovery: { newQueries: ['primary source'], newUrls: [] },
        budget: budget(),
      }),
    ).toEqual({
      action: 'continue',
      phase: 'search',
      reason: 'follow-up-discovered',
      nextRound: 2,
      partial: false,
    })
  })

  it('continues with fetch when only a verified new URL is discovered', () => {
    expect(
      decideRetrievalAction({
        providerSignal: 'continue',
        evidenceAvailable: true,
        afterToolResult: true,
        discovery: { newQueries: [], newUrls: ['https://example.com/next'] },
        budget: budget(),
      }),
    ).toEqual({
      action: 'continue',
      phase: 'fetch',
      reason: 'follow-up-discovered',
      nextRound: 2,
      partial: false,
    })
  })

  it('forces one tool-free finalization when a retrieval budget is exhausted', () => {
    expect(
      decideRetrievalAction({
        providerSignal: 'continue',
        evidenceAvailable: true,
        afterToolResult: true,
        discovery: { newQueries: ['more'], newUrls: [] },
        budget: budget({ elapsedMs: limits.maxWallTimeMs }),
      }),
    ).toEqual({
      action: 'force-finalize',
      reason: 'budget-exhausted',
      resource: 'maxWallTimeMs',
      partial: true,
    })
  })

  it('stops follow-up rounds at maxRetrievalRounds and preserves partial status', () => {
    expect(
      decideRetrievalAction({
        providerSignal: 'continue',
        evidenceAvailable: true,
        afterToolResult: true,
        discovery: { newQueries: ['more'], newUrls: [] },
        budget: budget({ retrievalRounds: limits.maxRetrievalRounds }),
      }),
    ).toEqual({
      action: 'force-finalize',
      reason: 'round-limit',
      resource: 'maxRetrievalRounds',
      partial: true,
    })
  })

  it('finishes without another retrieval when no new evidence was discovered', () => {
    expect(
      decideRetrievalAction({
        providerSignal: 'continue',
        evidenceAvailable: true,
        afterToolResult: true,
        discovery: { newQueries: [], newUrls: [] },
        budget: budget(),
      }),
    ).toEqual({
      action: 'finish',
      reason: 'no-new-evidence',
      partial: false,
    })
  })
})
