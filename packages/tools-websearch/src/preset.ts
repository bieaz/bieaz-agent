import { definePlugin } from '@crawler-agent/runtime/index.js'
import { createToolRegistry, toolRegistryToken } from '@crawler-agent/core/index.js'
import { createWebSearchTool } from './tool.js'
import type { Context, Plugin, ServiceToken } from '@crawler-agent/runtime/index.js'
import type { ToolRegistry } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from './types.js'

export interface WebSearchPresetOptions {
  readonly client: WebSearchClient
  readonly registryToken?: ServiceToken<ToolRegistry>
}

export interface PresetDescriptor<TOptions> {
  readonly name: string
  readonly description: string
  readonly create: (options: TOptions) => Plugin
}

export interface RegistryServices {
  readonly toolRegistry: ToolRegistry
}

export function webSearchPreset(options: WebSearchPresetOptions): Plugin {
  const registryToken = options.registryToken ?? toolRegistryToken
  return definePlugin('websearch', (context) => {
    const registry = context.get(registryToken) ?? createToolRegistry()
    if (!context.has(registryToken)) {
      context.set(registryToken, registry)
    }
    registry.register(createWebSearchTool(options.client))
  })
}

export function createPresetDescriptor<TOptions>(descriptor: {
  name: string
  description: string
  create: (options: TOptions) => Plugin
}): PresetDescriptor<TOptions> {
  return descriptor
}

export async function installPreset(context: Context, plugin: Plugin): Promise<void> {
  await context.use(plugin)
}

export const webSearchPresetDescriptor = createPresetDescriptor<WebSearchPresetOptions>({
  name: 'websearch',
  description: 'Registers a websearch tool with the shared tool registry.',
  create: webSearchPreset,
})

export type { WebSearchClient } from './types.js'
