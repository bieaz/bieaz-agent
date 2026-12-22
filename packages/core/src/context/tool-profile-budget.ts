import type { RunBudgetProfileName } from '../tools/types.js'

export interface ToolProfileBudget {
  readonly maxSearchSnippetBytes: number
  readonly maxSearchResultBytes: number
  readonly maxSearchTimeoutMs: number
  readonly maxFetchTextBytes: number
  readonly maxExtractBytes: number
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
  maxSearchTimeoutMs: 5_000,
  maxFetchTextBytes: 4_000,
  maxExtractBytes: 8_192,
  maxFetchPayloadBytes: 12_288,
  maxFetchSegments: 24,
  maxFetchNavigationLinks: 12,
  maxFetchNavigationBytes: 1_200,
  maxFetchSegmentPreviewBytes: 96,
  maxFetchTimeoutMs: 10_000,
  maxToolTimeoutMs: 12_000,
})

export const BALANCED_TOOL_PROFILE_BUDGET: ToolProfileBudget = Object.freeze({
  maxSearchSnippetBytes: 320,
  maxSearchResultBytes: 4_096,
  maxSearchTimeoutMs: 3_500,
  maxFetchTextBytes: 3_000,
  maxExtractBytes: 4_096,
  maxFetchPayloadBytes: 8_192,
  maxFetchSegments: 12,
  maxFetchNavigationLinks: 8,
  maxFetchNavigationBytes: 800,
  maxFetchSegmentPreviewBytes: 64,
  maxFetchTimeoutMs: 7_500,
  maxToolTimeoutMs: 9_000,
})

export const HIGH_RECALL_TOOL_PROFILE_BUDGET: ToolProfileBudget = Object.freeze({
  maxSearchSnippetBytes: 640,
  maxSearchResultBytes: 8_192,
  maxSearchTimeoutMs: 5_000,
  maxFetchTextBytes: 6_000,
  maxExtractBytes: 8_192,
  maxFetchPayloadBytes: 16_384,
  maxFetchSegments: 24,
  maxFetchNavigationLinks: 16,
  maxFetchNavigationBytes: 1_600,
  maxFetchSegmentPreviewBytes: 128,
  maxFetchTimeoutMs: 10_000,
  maxToolTimeoutMs: 12_000,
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
