import { createToolRegistry, toolRegistryToken } from '@crawler-agent/core/index.js'
import type { ToolRegistry } from '@crawler-agent/core/index.js'
import { definePlugin } from '@crawler-agent/runtime/index.js'
import type { Plugin, ServiceToken } from '@crawler-agent/runtime/index.js'
import { createCrawlerAgent } from './agent.js'
import { createCrawlSiteTool } from './tool.js'
import type { CrawlPageFetcher, CrawlerPolicy } from './types.js'

export interface CrawlerPresetOptions {
  readonly client: CrawlPageFetcher
  readonly policy?: Partial<Omit<CrawlerPolicy, 'scope'>>
  readonly registryToken?: ServiceToken<ToolRegistry>
}

export function crawlerPreset(options: CrawlerPresetOptions): Plugin {
  const registryToken = options.registryToken ?? toolRegistryToken
  const agent = createCrawlerAgent({
    client: options.client,
    policy: {
      ...options.policy,
      maxPages: options.policy?.maxPages ?? 3,
      maxDepth: options.policy?.maxDepth ?? 1,
      maxDurationMs: options.policy?.maxDurationMs ?? 4000,
    },
  })

  return definePlugin('crawler', (context) => {
    const registry = context.get(registryToken) ?? createToolRegistry()
    if (!context.has(registryToken)) context.set(registryToken, registry)
    registry.register(createCrawlSiteTool(agent))
  })
}

export function createCrawlerPresetDescriptor(): {
  name: string
  description: string
  create: (options: CrawlerPresetOptions) => Plugin
} {
  return {
    name: 'crawler',
    description: 'Registers the policy-controlled crawl_site tool.',
    create: crawlerPreset,
  }
}
