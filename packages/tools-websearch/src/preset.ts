import { definePlugin } from '@crawler-agent/runtime/index.js'
import { createToolRegistry } from '@crawler-agent/core/index.js'
import { createWebSearchTool } from './tool.js'
import type { Context, Plugin } from '@crawler-agent/runtime/index.js'
import type { ToolRegistry } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from './types.js'

export interface WebSearchPresetOptions {
  readonly client: WebSearchClient
  readonly registryKey?: string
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
  return definePlugin('websearch', (context) => {
    const registry = context.has('toolRegistry')
      ? context.require<ToolRegistry>('toolRegistry')
      : createToolRegistry()
    if (!context.has('toolRegistry')) {
      context.set('toolRegistry', registry)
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

export function installPreset(context: Context, plugin: Plugin): void {
  context.use(plugin)
}

export const webSearchPresetDescriptor = createPresetDescriptor<WebSearchPresetOptions>({
  name: 'websearch',
  description: 'Registers a websearch tool with the shared tool registry.',
  create: webSearchPreset,
})

export type { WebSearchClient } from './types.js'
