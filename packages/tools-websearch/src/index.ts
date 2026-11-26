export type { DuckDuckGoClientOptions } from './duckduckgo.js'
export { DuckDuckGoClient } from './duckduckgo.js'
export type { TavilyClientOptions } from './tavily.js'
export { TavilyClient } from './tavily.js'
export type {
  WebSearchClient,
  WebSearchInput,
  WebSearchOutput,
  WebSearchResultItem,
} from './types.js'
export { createWebSearchTool } from './tool.js'
export type { PresetDescriptor, RegistryServices, WebSearchPresetOptions } from './preset.js'
export {
  createPresetDescriptor,
  installPreset,
  webSearchPreset,
  webSearchPresetDescriptor,
} from './preset.js'
