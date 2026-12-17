export type { DuckDuckGoClientOptions } from './duckduckgo.js'
export { DuckDuckGoClient } from './duckduckgo.js'
export type { TavilyClientOptions } from './tavily.js'
export { TavilyClient } from './tavily.js'
export type {
  WebSearchBackendDiagnostic,
  WebSearchBackendHealthOptions,
  WebSearchBackendStatus,
  WebSearchClient,
  WebSearchDiagnostics,
  WebSearchFallbackReason,
  WebSearchInput,
  WebSearchOutput,
  WebSearchResultItem,
} from './types.js'
export { createWebSearchTool } from './tool.js'
export type {
  MultiWebSearchClientOptions,
  WebSearchBackend,
  WebSearchFailurePolicy,
  WebSearchFusionStrategy,
} from './multi.js'
export { MultiWebSearchClient } from './multi.js'
export type { PresetDescriptor, RegistryServices, WebSearchPresetOptions } from './preset.js'
export {
  createPresetDescriptor,
  installPreset,
  webSearchPreset,
  webSearchPresetDescriptor,
} from './preset.js'
export { rankSearchSources, SEARCH_SOURCE_QUALITY_STATUSES } from './source-ranking.js'
export type {
  RankSearchSourcesOptions,
  RankedSearchSource,
  SearchSourceCandidate,
  SearchSourceQualityInput,
  SearchSourceQualityStatus,
} from './source-ranking.js'
