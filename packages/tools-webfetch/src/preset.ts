import { definePlugin } from '@crawler-agent/runtime/index.js'
import { createToolRegistry, toolRegistryToken } from '@crawler-agent/core/index.js'
import type { Plugin, ServiceToken } from '@crawler-agent/runtime/index.js'
import type { ToolRegistry } from '@crawler-agent/core/index.js'
import type { WebFetchClient } from './client.js'
import { createExtractContentTool, createFetchPageTool, createParseLinksTool } from './tools.js'

export interface WebFetchPresetOptions {
  readonly client: WebFetchClient
  readonly registryToken?: ServiceToken<ToolRegistry>
}

export function webFetchPreset(options: WebFetchPresetOptions): Plugin {
  const registryToken = options.registryToken ?? toolRegistryToken
  return definePlugin('webfetch', (context) => {
    const registry = context.get(registryToken) ?? createToolRegistry()
    if (!context.has(registryToken)) {
      context.set(registryToken, registry)
    }
    registry.register(createFetchPageTool(options.client))
    registry.register(createParseLinksTool())
    registry.register(createExtractContentTool())
  })
}

export function createWebFetchPresetDescriptor(): {
  name: string
  description: string
  create: (options: WebFetchPresetOptions) => Plugin
} {
  return {
    name: 'webfetch',
    description: 'Registers fetch_page, parse_links, and extract_content tools.',
    create: webFetchPreset,
  }
}
