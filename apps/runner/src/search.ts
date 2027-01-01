import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createEnvSearchClient } from '@crawler-agent/tui-core/index.js'
import type { EnvSearchClientOptions } from '@crawler-agent/tui-core/index.js'

export type RunnerSearchClientOptions = EnvSearchClientOptions

export function createRunnerSearchClient(
  env: NodeJS.ProcessEnv = process.env,
  options: RunnerSearchClientOptions = {},
): WebSearchClient {
  return createEnvSearchClient(env, options)
}
