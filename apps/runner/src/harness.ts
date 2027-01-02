import { crawlerPreset } from '@crawler-agent/crawler-agent/index.js'
import type { RunBudgetProfileInput } from '@crawler-agent/core/index.js'
import { runStorePreset } from '@crawler-agent/run-store/index.js'
import type { RunStore } from '@crawler-agent/run-store/index.js'
import {
  WebFetchClient,
  createFirecrawlFallback,
  webFetchPreset,
  type FirecrawlFallback,
} from '@crawler-agent/tools-webfetch/index.js'
import { webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { RETRIEVAL_SYSTEM_PROMPT, createMiniHarness } from '@crawler-agent/tui-core/index.js'
import type { MiniHarness, MiniHarnessOptions } from '@crawler-agent/tui-core/index.js'

export const RUNNER_SYSTEM_PROMPT = [
  RETRIEVAL_SYSTEM_PROMPT,
  [
    'You are running inside the Runner adapter.',
    'Return a concise, evidence-based final answer. Do not expose credentials or signed URLs.',
    'Do not add Runner protocol wrappers; the adapter formats the final result envelope.',
  ].join('\n'),
].join('\n\n')

export interface RunnerHarnessOptions {
  readonly provider: MiniHarnessOptions['provider']
  readonly searchClient: WebSearchClient
  readonly fetchClient?: WebFetchClient
  readonly maxSteps?: number
  readonly toolTimeoutMs?: number
  readonly toolNames?: readonly string[]
  readonly budgetProfile?: RunBudgetProfileInput
  readonly runStore?: RunStore
  readonly renderFallback?: FirecrawlFallback
}

export async function createRunnerHarness(options: RunnerHarnessOptions): Promise<MiniHarness> {
  const fetchClient = options.fetchClient ?? new WebFetchClient()
  const harness = await createMiniHarness({
    provider: options.provider,
    systemPrompt: RUNNER_SYSTEM_PROMPT,
    maxSteps: options.maxSteps ?? 12,
    ...(options.toolTimeoutMs === undefined ? {} : { toolTimeoutMs: options.toolTimeoutMs }),
    ...(options.toolNames === undefined ? {} : { toolNames: options.toolNames }),
    plugins: [
      ...(options.runStore === undefined ? [] : [runStorePreset({ store: options.runStore })]),
      webSearchPreset({ client: options.searchClient }),
      webFetchPreset({
        client: fetchClient,
        ...(options.renderFallback === undefined ? {} : { renderFallback: options.renderFallback }),
      }),
      crawlerPreset({ client: fetchClient }),
    ],
  })
  const defaultBudgetProfile = options.budgetProfile
  if (defaultBudgetProfile === undefined) {
    return harness
  }
  return {
    ...harness,
    run(input, runOptions) {
      return harness.run(input, {
        ...runOptions,
        budgetProfile: runOptions?.budgetProfile ?? defaultBudgetProfile,
      })
    },
  }
}
