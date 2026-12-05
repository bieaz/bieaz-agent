export type {
  FetchedLink,
  FetchedPage,
  WebFetchClientOptions,
  WebFetchDependencies,
} from './types.js'
export type { WebFetchInput } from './client.js'
export { WebFetchClient } from './client.js'
export type { ParseLinksInput } from './parse.js'
export { parseLinks } from './parse.js'
export type { ExtractContentInput } from './extract.js'
export { extractContent } from './extract.js'
export { createExtractContentTool, createFetchPageTool, createParseLinksTool } from './tools.js'
export type { WebFetchPresetOptions } from './preset.js'
export { createWebFetchPresetDescriptor, webFetchPreset } from './preset.js'
