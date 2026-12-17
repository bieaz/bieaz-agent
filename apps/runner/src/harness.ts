import { crawlerPreset } from '@crawler-agent/crawler-agent/index.js'
import { WebFetchClient, webFetchPreset } from '@crawler-agent/tools-webfetch/index.js'
import { webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createMiniHarness } from '@crawler-agent/tui-core/index.js'
import type { MiniHarness, MiniHarnessOptions } from '@crawler-agent/tui-core/index.js'

export const RUNNER_SYSTEM_PROMPT =
  'You are a web research agent. Use the available search and fetch tools when needed. ' +
  'Return a concise, evidence-based final answer. Do not expose credentials or signed URLs. ' +
  'You have a limited research budget: avoid repeated or failed searches, stop when the evidence is sufficient, ' +
  'and return a best-effort answer instead of continuing indefinitely.'

export interface RunnerHarnessOptions {
  readonly provider: MiniHarnessOptions['provider']
  readonly searchClient: WebSearchClient
  readonly fetchClient?: WebFetchClient
  readonly maxSteps?: number
  readonly toolTimeoutMs?: number
}

export async function createRunnerHarness(options: RunnerHarnessOptions): Promise<MiniHarness> {
  const fetchClient = options.fetchClient ?? new WebFetchClient({ timeoutMs: 10_000 })
  return createMiniHarness({
    provider: options.provider,
    systemPrompt: RUNNER_SYSTEM_PROMPT,
    maxSteps: options.maxSteps ?? 12,
    toolTimeoutMs: options.toolTimeoutMs ?? 12_000,
    plugins: [
      webSearchPreset({ client: options.searchClient }),
      webFetchPreset({ client: fetchClient }),
      crawlerPreset({ client: fetchClient }),
    ],
  })
}
