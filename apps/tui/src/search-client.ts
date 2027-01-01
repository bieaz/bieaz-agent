import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createEnvSearchClient } from '@crawler-agent/tui-core/index.js'
import type { EnvSearchClientOptions } from '@crawler-agent/tui-core/index.js'

export function createTuiSearchClient(
  env: NodeJS.ProcessEnv = process.env,
  options: EnvSearchClientOptions = {},
): WebSearchClient {
  return createEnvSearchClient(env, options)
}
