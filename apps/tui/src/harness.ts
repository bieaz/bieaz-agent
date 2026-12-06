import { crawlerPreset } from '@crawler-agent/crawler-agent/index.js'
import type { CrawlerPolicy } from '@crawler-agent/crawler-agent/index.js'
import { WebFetchClient, webFetchPreset } from '@crawler-agent/tools-webfetch/index.js'
import { webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import { createMiniHarness } from '@crawler-agent/tui-core/index.js'
import type { MiniHarness, MiniHarnessOptions } from '@crawler-agent/tui-core/index.js'

export interface TuiHarnessOptions {
  readonly provider: MiniHarnessOptions['provider']
  readonly searchClient: WebSearchClient
  readonly fetchClient?: WebFetchClient
  readonly crawlerPolicy?: Partial<Omit<CrawlerPolicy, 'scope'>>
}

export async function createTuiHarness(options: TuiHarnessOptions): Promise<MiniHarness> {
  const fetchClient = options.fetchClient ?? new WebFetchClient()
  const crawler = options.crawlerPolicy
    ? crawlerPreset({ client: fetchClient, policy: options.crawlerPolicy })
    : crawlerPreset({ client: fetchClient })

  return createMiniHarness({
    provider: options.provider,
    plugins: [
      webSearchPreset({ client: options.searchClient }),
      webFetchPreset({ client: fetchClient }),
      crawler,
    ],
  })
}
