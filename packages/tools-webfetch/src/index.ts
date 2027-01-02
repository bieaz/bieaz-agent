export type {
  FetchedLink,
  FetchedPage,
  PageQuality,
  PageQualityStatus,
  StructuredContentSummary,
  WebFetchClientOptions,
  WebFetchContentKind,
  WebFetchDependencies,
  WebFetchDiagnosticStatus,
  WebFetchDiagnostics,
  WebFetchFailureKind,
  WebFetchRedirectHop,
  WebFetchResponseMetadata,
  WebFetchRequestGuard,
} from './types.js'
export type { WebFetchErrorCode } from './errors.js'
export { WebFetchError } from './errors.js'
export type { WebFetchInput } from './client.js'
export { WebFetchClient } from './client.js'
export type { ParseLinksInput } from './parse.js'
export { parseLinks } from './parse.js'
export type {
  ExtractContentFailureReason,
  ExtractContentInput,
  ExtractContentResult,
} from './extract.js'
export { extractContent, extractContentResult } from './extract.js'
export { classifyPageQuality, classifyStructuredContentQuality } from './page-quality.js'
export type { ClassifyPageQualityInput } from './page-quality.js'
export { PageSnapshotCache } from './page-snapshot.js'
export type {
  PageSnapshot,
  PageSnapshotCacheOptions,
  PageSnapshotCacheStatistics,
  PageSnapshotFetchRequest,
  PageSnapshotLoader,
  PageSnapshotRecovery,
} from './page-snapshot.js'
export {
  buildSegmentIndex,
  emptySegmentIndex,
  recoverSegmentHtml,
  SEGMENT_KINDS,
} from './segment-index.js'
export type { BuildSegmentIndexInput, Segment, SegmentIndex, SegmentKind } from './segment-index.js'
export { createExtractContentTool, createFetchPageTool, createParseLinksTool } from './tools.js'
export type {
  EmbeddedJsonExtractionResult,
  EmbeddedJsonFailureReason,
  EmbeddedJsonKind,
} from './embedded-json.js'
export { extractEmbeddedJsonBlocks } from './embedded-json.js'
export type { StructuredContentProjection } from './structured-content.js'
export type {
  StructuredRange,
  StructuredRangeContentKind,
  StructuredRangeExtractionInput,
  StructuredRangeExtractionResult,
  StructuredRangeFailureReason,
  StructuredRangeUnit,
} from './range-extraction.js'
export { extractStructuredRange } from './range-extraction.js'
export { detectContentKind, projectStructuredContent } from './structured-content.js'
export type { WebFetchFailureClassification } from './failure-policy.js'
export { classifyWebFetchFailure } from './failure-policy.js'
export type { FetchPageToolOptions } from './tools.js'
export type { WebFetchPresetOptions } from './preset.js'
export { createWebFetchPresetDescriptor, webFetchPreset } from './preset.js'

export {
  createFirecrawlFallback,
  type FirecrawlFallback,
  type FirecrawlFallbackOptions,
} from './firecrawl-fallback.js'
