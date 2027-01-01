import type { RunBudgetProfileName } from '../tools/types.js'

export interface ToolProfileBudget {
  readonly maxSearchSnippetBytes: number
  readonly maxSearchResultBytes: number
  readonly maxSearchTimeoutMs: number
  readonly maxFetchTextBytes: number
  readonly maxExtractBytes: number
  readonly maxExtractCalls: number
  readonly maxExtractCallsPerSnapshot: number
  readonly maxFetchPayloadBytes: number
  readonly maxFetchSegments: number
  readonly maxFetchNavigationLinks: number
  readonly maxFetchNavigationBytes: number
  readonly maxFetchSegmentPreviewBytes: number
  readonly maxFetchTimeoutMs: number
  readonly maxToolTimeoutMs: number
}

export const DEFAULT_TOOL_PROFILE_BUDGET: ToolProfileBudget = Object.freeze({
  maxSearchSnippetBytes: 480,
  maxSearchResultBytes: 6_144,
  maxSearchTimeoutMs: 15_000,
  maxFetchTextBytes: 4_000,
  maxExtractBytes: 8_192,
  maxExtractCalls: 8,
  maxExtractCallsPerSnapshot: 3,
  maxFetchPayloadBytes: 12_288,
  maxFetchSegments: 24,
  maxFetchNavigationLinks: 12,
  maxFetchNavigationBytes: 1_200,
  maxFetchSegmentPreviewBytes: 96,
  maxFetchTimeoutMs: 15_000,
  maxToolTimeoutMs: 30_000,
})

export const BALANCED_TOOL_PROFILE_BUDGET: ToolProfileBudget = Object.freeze({
  maxSearchSnippetBytes: 320,
  maxSearchResultBytes: 4_096,
  maxSearchTimeoutMs: 15_000,
  maxFetchTextBytes: 3_000,
  maxExtractBytes: 4_096,
  maxExtractCalls: 8,
  maxExtractCallsPerSnapshot: 3,
  maxFetchPayloadBytes: 8_192,
  maxFetchSegments: 12,
  maxFetchNavigationLinks: 8,
  maxFetchNavigationBytes: 800,
  maxFetchSegmentPreviewBytes: 64,
  maxFetchTimeoutMs: 15_000,
  maxToolTimeoutMs: 30_000,
})

export const HIGH_RECALL_TOOL_PROFILE_BUDGET: ToolProfileBudget = Object.freeze({
  maxSearchSnippetBytes: 640,
  maxSearchResultBytes: 8_192,
  maxSearchTimeoutMs: 20_000,
  maxFetchTextBytes: 6_000,
  maxExtractBytes: 8_192,
  maxExtractCalls: 12,
  maxExtractCallsPerSnapshot: 4,
  maxFetchPayloadBytes: 16_384,
  maxFetchSegments: 24,
  maxFetchNavigationLinks: 16,
  maxFetchNavigationBytes: 1_600,
  maxFetchSegmentPreviewBytes: 128,
  maxFetchTimeoutMs: 20_000,
  maxToolTimeoutMs: 30_000,
})

export function resolveToolProfileBudget(profile?: RunBudgetProfileName): ToolProfileBudget {
  if (profile === 'high-recall') {
    return HIGH_RECALL_TOOL_PROFILE_BUDGET
  }
  if (profile === 'balanced') {
    return BALANCED_TOOL_PROFILE_BUDGET
  }
  return DEFAULT_TOOL_PROFILE_BUDGET
}
