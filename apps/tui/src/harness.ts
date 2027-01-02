import { crawlerPreset } from '@crawler-agent/crawler-agent/index.js'
import type { CrawlerPolicy } from '@crawler-agent/crawler-agent/index.js'
import { createJsonlRunStore, runStorePreset } from '@crawler-agent/run-store/index.js'
import { WebFetchClient, webFetchPreset } from '@crawler-agent/tools-webfetch/index.js'
import { webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { RETRIEVAL_SYSTEM_PROMPT, createMiniHarness } from '@crawler-agent/tui-core/index.js'
import type { MiniHarness, MiniHarnessOptions } from '@crawler-agent/tui-core/index.js'

export interface TuiHarnessOptions {
  readonly provider: MiniHarnessOptions['provider']
  readonly searchClient: WebSearchClient
  readonly fetchClient?: WebFetchClient
  readonly crawlerPolicy?: Partial<Omit<CrawlerPolicy, 'scope'>>
  readonly toolNames?: readonly string[]
  readonly runsDir?: string
}

export async function createTuiHarness(options: TuiHarnessOptions): Promise<MiniHarness> {
  const fetchClient = options.fetchClient ?? new WebFetchClient()
  const runStore = createJsonlRunStore({ rootDir: options.runsDir ?? 'runs' })
  const crawler = options.crawlerPolicy
    ? crawlerPreset({ client: fetchClient, policy: options.crawlerPolicy })
    : crawlerPreset({ client: fetchClient })

  return createMiniHarness({
    provider: options.provider,
    systemPrompt: RETRIEVAL_SYSTEM_PROMPT,
    ...(options.toolNames === undefined ? {} : { toolNames: options.toolNames }),
    plugins: [
      runStorePreset({ store: runStore }),
      webSearchPreset({ client: options.searchClient }),
      webFetchPreset({ client: fetchClient }),
      crawler,
    ],
  })
}
