import type { Message, ToolMessage } from '../session/types.js'
import { estimateTextTokens } from './token-estimate.js'

export type ContextProjectionProfile = 'balanced' | 'high-recall'

export interface ContextProjectionOptions {
  readonly maxBytes: number
  readonly maxEstimatedTokens?: number
  readonly profile?: ContextProjectionProfile
}

export interface ProjectedArtifactReference {
  readonly toolCallId: string
  readonly artifactId: string
}

export interface ProjectedSegmentReference {
  readonly kind: string
  readonly ref: string
  readonly toolCallId: string
}

export interface ContextProjectionComposition {
  readonly beforeBytes: number
  readonly afterBytes: number
  readonly estimatedTokens: number
  readonly omittedMessages: number
  readonly omittedToolCalls: number
  readonly omittedSegments: number
  readonly profile: ContextProjectionProfile
}

export interface ContextProjection {
  readonly messages: readonly Message[]
  readonly omittedToolCalls: number
  readonly contextComposition: ContextProjectionComposition
  readonly artifacts: readonly ProjectedArtifactReference[]
  readonly segments: readonly ProjectedSegmentReference[]
}

interface SegmentReference {
  readonly kind: string
  readonly ref: string
}

interface ToolAnalysis {
  readonly summary: string
  readonly sources: readonly string[]
  readonly artifacts: readonly string[]
  readonly segments: readonly SegmentReference[]
  readonly navigation: readonly string[]
  readonly errorCode?: string
  readonly terminationReason?: string
}

interface MessageGroup {
  readonly start: number
  readonly end: number
  readonly indexes: readonly number[]
  readonly priority: number
  readonly required: boolean
}

interface ProjectionContext {
  readonly messages: readonly Message[]
  readonly analyses: readonly (ToolAnalysis | undefined)[]
  readonly lastUserIndex: number
  readonly lastIndex: number
  readonly profile: ContextProjectionProfile
}

interface ProjectedGroup {
  readonly base: readonly Message[]
  readonly rich: readonly Message[]
}

const PROFILE_QUOTAS: Readonly<
  Record<ContextProjectionProfile, { readonly total: number; readonly perKind: number }>
> = {
  balanced: { total: 6, perKind: 1 },
  'high-recall': { total: 18, perKind: 3 },
}

const SEGMENT_KIND_ORDER = [
  'navigation',
  'pagination',
  'table',
  'footnote',
  'appendix',
  'heading',
  'metadata',
  'list',
  'body',
  'link',
] as const

const URL_KEY_PATTERN = /^(?:url|finalUrl|canonicalUrl|href|sourceUrl)$/u
const ARTIFACT_KEY_PATTERN = /artifact/iu
const SEGMENT_REF_PATTERN = /snapshot:[^#\s]+#(?:index|segment=[^\s"'<>]+)/gu
const URL_PATTERN = /https?:\/\/[^\s"'<>\\]+/gu
const SUMMARY_BYTES = 480
const LARGE_EXTRACT_PROJECTION_BYTES = 1_024

export function projectContext(
  messages: readonly Message[],
  options: ContextProjectionOptions,
): ContextProjection {
  validateOptions(options)
  const profile = options.profile ?? 'balanced'
  const maxBytes = options.maxBytes
  const maxEstimatedTokens = options.maxEstimatedTokens
  const context: ProjectionContext = {
    messages,
    analyses: messages.map((message) =>
      message.role === 'tool' ? analyzeToolMessage(message) : undefined,
    ),
    lastUserIndex: findLastIndex(messages, (message) => message.role === 'user'),
    lastIndex: messages.length - 1,
    profile,
  }
  const groups = buildGroups(context)
  const projectedGroups = groups.map((group) => projectGroup(group, context))
  const beforeBytes = jsonBytes(messages)

  const selected = new Map<number, boolean>()
  for (const [index, group] of groups.entries()) {
    if (group.required) {
      selected.set(index, false)
    }
  }

  for (let priority = 1; priority <= 5; priority++) {
    for (const [index, group] of groups.entries()) {
      if (selected.has(index) || group.priority !== priority) {
        continue
      }
      const candidate = new Map(selected)
      candidate.set(index, false)
      if (fitsBudget(assemble(candidate, groups, projectedGroups), maxBytes, maxEstimatedTokens)) {
        selected.clear()
        for (const entry of candidate) {
          selected.set(entry[0], entry[1])
        }
      }
    }
  }

  const upgradeOrder = [...selected.keys()].sort((left, right) => {
    const leftGroup = groups[left]
    const rightGroup = groups[right]
    if (leftGroup === undefined || rightGroup === undefined) {
      return left - right
    }
    return leftGroup.priority - rightGroup.priority || leftGroup.start - rightGroup.start
  })
  for (const index of upgradeOrder) {
    if (selected.get(index) === true) {
      continue
    }
    const candidate = new Map(selected)
    candidate.set(index, true)
    if (fitsBudget(assemble(candidate, groups, projectedGroups), maxBytes, maxEstimatedTokens)) {
      selected.clear()
      for (const entry of candidate) {
        selected.set(entry[0], entry[1])
      }
    }
  }

  const projectedMessages = assemble(selected, groups, projectedGroups)
  const afterBytes = jsonBytes(projectedMessages)
  const selectedIndexes = new Set<number>()
  for (const groupIndex of selected.keys()) {
    const group = groups[groupIndex]
    if (group === undefined) continue
    for (const messageIndex of group.indexes) {
      selectedIndexes.add(messageIndex)
    }
  }

  const omittedToolCalls = messages.filter(
    (message, index) => message.role === 'tool' && !selectedIndexes.has(index),
  ).length
  const artifacts = collectArtifacts(selected, groups, context)
  const segments = collectSegments(selected, groups, context)
  const totalSegmentCount = context.analyses.reduce(
    (total, analysis) => total + (analysis?.segments.length ?? 0),
    0,
  )
  const omittedSegments = Math.max(0, totalSegmentCount - segments.length)

  return {
    messages: projectedMessages,
    omittedToolCalls,
    contextComposition: {
      beforeBytes,
      afterBytes,
      estimatedTokens: estimateTextTokens(JSON.stringify(projectedMessages) ?? ''),
      omittedMessages: messages.length - projectedMessages.length,
      omittedToolCalls,
      omittedSegments,
      profile,
    },
    artifacts,
    segments,
  }
}

function validateOptions(options: ContextProjectionOptions): void {
  if (!Number.isFinite(options.maxBytes) || options.maxBytes < 0) {
    throw new RangeError('maxBytes must be a non-negative finite number')
  }
  if (
    options.maxEstimatedTokens !== undefined &&
    (!Number.isFinite(options.maxEstimatedTokens) || options.maxEstimatedTokens <= 0)
  ) {
    throw new RangeError('maxEstimatedTokens must be a positive finite number')
  }
}

function buildGroups(context: ProjectionContext): readonly MessageGroup[] {
  const groups: MessageGroup[] = []
  let index = 0
  while (index < context.messages.length) {
    const message = context.messages[index]
    if (message === undefined) {
      index += 1
      continue
    }
    const indexes: number[] = [index]
    let end = index
    if (message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0) {
      let next = index + 1
      while (next < context.messages.length && context.messages[next]?.role === 'tool') {
        indexes.push(next)
        end = next
        next += 1
      }
      index = next
    } else {
      index += 1
    }
    groups.push({
      start: indexes[0] ?? index,
      end,
      indexes,
      priority: 5,
      required: indexes.some((messageIndex) => isRequiredMessage(messageIndex, context)),
    })
  }

  return groups.map((group) => ({
    ...group,
    priority: groupPriority(group, context),
  }))
}

function groupPriority(group: MessageGroup, context: ProjectionContext): number {
  if (group.required) {
    return 0
  }
  const groupMessages = group.indexes.flatMap((index) => {
    const message = context.messages[index]
    return message === undefined ? [] : [message]
  })
  const hasError = groupMessages.some(
    (message) => message.role === 'tool' && isErrorToolMessage(message, context, group.indexes),
  )
  const hasAssistantCalls = groupMessages.some(
    (message) => message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0,
  )
  const hasToolResults = groupMessages.some((message) => message.role === 'tool')

  const analyses = group.indexes
    .map((index) => context.analyses[index])
    .filter((analysis): analysis is ToolAnalysis => analysis !== undefined)
  if (
    !hasError &&
    analyses.some((analysis) => analysis.sources.length > 0 || analysis.artifacts.length > 0)
  ) {
    return 1
  }
  if (hasError || (hasAssistantCalls && !hasToolResults)) {
    return 2
  }
  if (analyses.some((analysis) => analysis.segments.length > 0 || analysis.navigation.length > 0)) {
    return 3
  }
  if (group.end >= context.messages.length - 3) {
    return 4
  }
  return 5
}

function isErrorToolMessage(
  message: ToolMessage,
  context: ProjectionContext,
  indexes: readonly number[],
): boolean {
  const messageIndex = indexes.find((index) => context.messages[index] === message)
  const analysis = messageIndex === undefined ? undefined : context.analyses[messageIndex]
  return (
    message.isError === true ||
    analysis?.errorCode !== undefined ||
    analysis?.terminationReason === 'error' ||
    analysis?.terminationReason === 'timeout' ||
    analysis?.terminationReason === 'budget-exhausted'
  )
}

function projectGroup(group: MessageGroup, context: ProjectionContext): ProjectedGroup {
  return {
    base: group.indexes.flatMap((index) => {
      const message = context.messages[index]
      return message === undefined ? [] : [projectMessage(message, index, context, false)]
    }),
    rich: group.indexes.flatMap((index) => {
      const message = context.messages[index]
      return message === undefined ? [] : [projectMessage(message, index, context, true)]
    }),
  }
}

function projectMessage(
  message: Message,
  index: number,
  context: ProjectionContext,
  rich: boolean,
): Message {
  if (isExactRequiredMessage(index, context)) {
    return message
  }
  if (message.role === 'tool') {
    const analysis = context.analyses[index]
    const forceCompact = shouldForceCompactOldExtract(message, index, context)
    if (rich && !forceCompact) {
      return message
    }
    if (analysis === undefined) {
      return message
    }
    const compact = JSON.stringify(buildProjectedToolPayload(message, analysis, context.profile))
    return {
      ...message,
      content: smallerContent(message.content, compact),
    }
  }
  if (rich) {
    return message
  }
  return {
    ...message,
    content: smallerContent(message.content, summarizeText(message.content, SUMMARY_BYTES)),
  }
}

function isRequiredMessage(index: number, context: ProjectionContext): boolean {
  const message = context.messages[index]
  if (message === undefined) {
    return false
  }
  return (
    message.role === 'system' ||
    (message.role === 'user' && index === context.lastUserIndex) ||
    index === context.lastIndex
  )
}

function isExactRequiredMessage(index: number, context: ProjectionContext): boolean {
  const message = context.messages[index]
  if (message === undefined) {
    return false
  }
  if (message.role === 'system' || (message.role === 'user' && index === context.lastUserIndex)) {
    return true
  }
  return index === context.lastIndex && message.role !== 'tool'
}

function shouldForceCompactOldExtract(
  message: ToolMessage,
  index: number,
  context: ProjectionContext,
): boolean {
  if (
    message.name !== 'extract_content' ||
    Buffer.byteLength(message.content, 'utf8') <= LARGE_EXTRACT_PROJECTION_BYTES
  ) {
    return false
  }
  return isOlderThanLatestToolGroup(index, context)
}

function isOlderThanLatestToolGroup(index: number, context: ProjectionContext): boolean {
  let latestToolIndex = -1
  for (let cursor = context.messages.length - 1; cursor >= 0; cursor--) {
    if (context.messages[cursor]?.role === 'tool') {
      latestToolIndex = cursor
      break
    }
  }
  if (latestToolIndex < 0 || index === latestToolIndex) {
    return false
  }
  for (let cursor = index + 1; cursor <= latestToolIndex; cursor++) {
    const message = context.messages[cursor]
    if (message?.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0) {
      return true
    }
  }
  return false
}

function buildProjectedToolPayload(
  message: ToolMessage,
  analysis: ToolAnalysis,
  profile: ContextProjectionProfile,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { projected: true }
  if (analysis.errorCode !== undefined || analysis.terminationReason !== undefined) {
    payload.error = {
      ...(analysis.errorCode === undefined ? {} : { code: analysis.errorCode }),
      ...(analysis.terminationReason === undefined
        ? {}
        : { terminationReason: analysis.terminationReason }),
    }
  }
  if (analysis.summary.length > 0) {
    payload.summary = analysis.summary
  }
  if (analysis.sources.length > 0) {
    payload.sources = analysis.sources
  }
  if (analysis.artifacts.length > 0) {
    payload.artifacts = analysis.artifacts
  }
  const selectedSegments = selectSegments(analysis.segments, profile)
  if (selectedSegments.length > 0) {
    payload.segments = selectedSegments.map((segment) => ({
      kind: segment.kind,
      ref: segment.ref,
    }))
  }
  if (analysis.navigation.length > 0) {
    payload.navigation = analysis.navigation
  }
  if (message.isError === true) {
    payload.isError = true
  }
  return payload
}

function analyzeToolMessage(message: ToolMessage): ToolAnalysis {
  const sources: string[] = []
  const artifacts: string[] = []
  const segments: SegmentReference[] = []
  const navigation: string[] = []
  let parsed: unknown

  try {
    parsed = JSON.parse(message.content)
  } catch {
    parsed = undefined
  }

  if (parsed !== undefined) {
    walkJson(parsed, (value, key) => {
      if (typeof value !== 'string') {
        return
      }
      if (key !== undefined && URL_KEY_PATTERN.test(key) && isHttpUrl(value)) {
        pushUnique(sources, value)
      } else if (isHttpUrl(value)) {
        pushUnique(sources, value)
      }
      if (
        (key !== undefined && ARTIFACT_KEY_PATTERN.test(key)) ||
        value.startsWith('.artifacts/') ||
        value.startsWith('artifact:')
      ) {
        pushUnique(artifacts, value)
      }
    })
    collectJsonSegments(parsed, segments)
    collectJsonNavigation(parsed, navigation)
  }

  for (const match of message.content.match(URL_PATTERN) ?? []) {
    pushUnique(sources, match)
  }
  for (const ref of message.content.match(SEGMENT_REF_PATTERN) ?? []) {
    pushUniqueSegment(segments, {
      kind: inferSegmentKind(ref),
      ref,
    })
  }
  for (const ref of message.segmentRefs ?? []) {
    pushUniqueSegment(segments, {
      kind: inferSegmentKind(ref),
      ref,
    })
  }
  for (const ref of message.artifactRefs ?? []) {
    pushUnique(artifacts, ref)
  }

  return {
    summary: message.contentSummary?.trim() || summarizeToolContent(message.content, SUMMARY_BYTES),
    sources: sources.slice(0, 12),
    artifacts: artifacts.slice(0, 12),
    segments,
    navigation: navigation.slice(0, 8),
    ...(message.errorCode === undefined ? {} : { errorCode: message.errorCode }),
    ...(message.terminationReason === undefined
      ? {}
      : { terminationReason: message.terminationReason }),
  }
}

function walkJson(
  value: unknown,
  visitor: (value: unknown, key?: string) => void,
  key?: string,
): void {
  visitor(value, key)
  if (Array.isArray(value)) {
    for (const item of value) {
      walkJson(item, visitor)
    }
    return
  }
  if (!isRecord(value)) {
    return
  }
  for (const [childKey, childValue] of Object.entries(value)) {
    walkJson(childValue, visitor, childKey)
  }
}

function collectJsonSegments(value: unknown, segments: SegmentReference[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectJsonSegments(item, segments)
    }
    return
  }
  if (!isRecord(value)) {
    return
  }
  const kind = typeof value.kind === 'string' ? value.kind : undefined
  const ref =
    typeof value.recoveryRef === 'string'
      ? value.recoveryRef
      : typeof value.ref === 'string'
        ? value.ref
        : undefined
  if (kind !== undefined && ref !== undefined && ref.startsWith('snapshot:')) {
    pushUniqueSegment(segments, { kind, ref })
  }
  for (const child of Object.values(value)) {
    collectJsonSegments(child, segments)
  }
}

function collectJsonNavigation(value: unknown, navigation: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectJsonNavigation(item, navigation)
    }
    return
  }
  if (!isRecord(value)) {
    return
  }
  if (typeof value.href === 'string' && typeof value.text === 'string') {
    pushUnique(navigation, `${value.text.trim()} -> ${value.href}`)
  }
  for (const child of Object.values(value)) {
    collectJsonNavigation(child, navigation)
  }
}

function selectSegments(
  segments: readonly SegmentReference[],
  profile: ContextProjectionProfile,
): readonly SegmentReference[] {
  const quota = PROFILE_QUOTAS[profile]
  const perKind = new Map<string, number>()
  const selected: SegmentReference[] = []
  for (const segment of segments) {
    if (selected.length >= quota.total) {
      break
    }
    const count = perKind.get(segment.kind) ?? 0
    if (count >= quota.perKind) {
      continue
    }
    perKind.set(segment.kind, count + 1)
    selected.push(segment)
  }
  return selected
}

function collectArtifacts(
  selected: ReadonlyMap<number, boolean>,
  groups: readonly MessageGroup[],
  context: ProjectionContext,
): readonly ProjectedArtifactReference[] {
  const artifacts: ProjectedArtifactReference[] = []
  const seen = new Set<string>()
  for (const [groupIndex] of selectedGroupEntries(selected, groups)) {
    const group = groups[groupIndex]
    if (group === undefined) continue
    for (const messageIndex of group.indexes) {
      const message = context.messages[messageIndex]
      const analysis = context.analyses[messageIndex]
      if (message?.role !== 'tool' || analysis === undefined) continue
      for (const artifactId of analysis.artifacts) {
        const key = `${message.toolCallId}\u0000${artifactId}`
        if (seen.has(key)) continue
        seen.add(key)
        artifacts.push({ toolCallId: message.toolCallId, artifactId })
      }
    }
  }
  return artifacts
}

function collectSegments(
  selected: ReadonlyMap<number, boolean>,
  groups: readonly MessageGroup[],
  context: ProjectionContext,
): readonly ProjectedSegmentReference[] {
  const segments: ProjectedSegmentReference[] = []
  const seen = new Set<string>()
  for (const [groupIndex, rich] of selectedGroupEntries(selected, groups)) {
    const group = groups[groupIndex]
    if (group === undefined) continue
    for (const messageIndex of group.indexes) {
      const message = context.messages[messageIndex]
      const analysis = context.analyses[messageIndex]
      if (message?.role !== 'tool' || analysis === undefined) continue
      const projected =
        rich || isExactRequiredMessage(messageIndex, context)
          ? analysis.segments
          : selectSegments(analysis.segments, context.profile)
      for (const segment of projected) {
        const key = `${message.toolCallId}\u0000${segment.kind}\u0000${segment.ref}`
        if (seen.has(key)) continue
        seen.add(key)
        segments.push({
          kind: segment.kind,
          ref: segment.ref,
          toolCallId: message.toolCallId,
        })
      }
    }
  }
  return segments
}

function assemble(
  selected: ReadonlyMap<number, boolean>,
  groups: readonly MessageGroup[],
  projectedGroups: readonly ProjectedGroup[],
): readonly Message[] {
  return selectedGroupEntries(selected, groups).flatMap(([groupIndex, rich]) => {
    const projected = projectedGroups[groupIndex]
    if (projected === undefined) return []
    return rich ? projected.rich : projected.base
  })
}

function selectedGroupEntries(
  selected: ReadonlyMap<number, boolean>,
  groups: readonly MessageGroup[],
): readonly (readonly [number, boolean])[] {
  return [...selected.entries()].sort((left, right) => {
    const leftGroup = groups[left[0]]
    const rightGroup = groups[right[0]]
    return (leftGroup?.start ?? 0) - (rightGroup?.start ?? 0)
  })
}

function inferSegmentKind(ref: string): string {
  if (/#index$/u.test(ref)) {
    return 'index'
  }
  const lower = ref.toLowerCase()
  for (const kind of SEGMENT_KIND_ORDER) {
    if (lower.includes(kind)) {
      return kind
    }
  }
  return 'unknown'
}

function summarizeToolContent(content: string, maxBytes: number): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return summarizeText(content, maxBytes)
  }

  const preferred = preferredToolText(parsed)
  return preferred === undefined
    ? summarizeText(content, maxBytes)
    : summarizeText(preferred, maxBytes)
}

function preferredToolText(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => preferredToolText(item))
      .filter((item): item is string => !!item)
    return parts.length === 0 ? undefined : parts.join(' ')
  }
  if (!isRecord(value)) return undefined

  for (const key of ['body', 'answer', 'excerpt']) {
    const candidate = value[key]
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate
  }

  const segmentIndex = value.segmentIndex
  if (isRecord(segmentIndex) && Array.isArray(segmentIndex.segments)) {
    const priority = new Set(['body', 'table', 'list', 'heading'])
    const previews = segmentIndex.segments
      .filter(
        (segment): segment is Record<string, unknown> =>
          isRecord(segment) &&
          typeof segment.kind === 'string' &&
          priority.has(segment.kind) &&
          typeof segment.preview === 'string' &&
          segment.preview.trim().length > 0,
      )
      .map((segment) => String(segment.preview))
    if (previews.length > 0) return previews.join(' ')
  }

  for (const key of ['text', 'content', 'snippet', 'summary', 'title']) {
    const candidate = value[key]
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate
  }
  if (Array.isArray(value.results)) {
    const parts = value.results
      .map((item) => {
        if (!isRecord(item)) return undefined
        const title = typeof item.title === 'string' ? item.title : ''
        const snippet = typeof item.snippet === 'string' ? item.snippet : ''
        return `${title} ${snippet}`.trim()
      })
      .filter((item): item is string => item !== undefined && item.length > 0)
    if (parts.length > 0) return parts.join(' ')
  }
  return undefined
}

function summarizeText(input: string, maxBytes: number): string {
  return truncateUtf8(input.replace(/\s+/gu, ' ').trim(), maxBytes)
}

function smallerContent(original: string, candidate: string): string {
  return Buffer.byteLength(candidate, 'utf8') < Buffer.byteLength(original, 'utf8')
    ? candidate
    : original
}

function truncateUtf8(input: string, maxBytes: number): string {
  let output = ''
  let bytes = 0
  for (const character of input) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    if (bytes + characterBytes > maxBytes) {
      break
    }
    output += character
    bytes += characterBytes
  }
  return output
}

function fitsBudget(
  value: unknown,
  maxBytes: number,
  maxEstimatedTokens: number | undefined,
): boolean {
  const serialized = JSON.stringify(value) ?? ''
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    return false
  }
  return maxEstimatedTokens === undefined || estimateTextTokens(serialized) <= maxEstimatedTokens
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function findLastIndex<T>(
  values: readonly T[],
  predicate: (value: T, index: number) => boolean,
): number {
  for (let index = values.length - 1; index >= 0; index--) {
    const value = values[index]
    if (value !== undefined && predicate(value, index)) {
      return index
    }
  }
  return -1
}

function pushUnique(values: string[], value: string): void {
  if (!values.includes(value)) {
    values.push(value)
  }
}

function pushUniqueSegment(values: SegmentReference[], segment: SegmentReference): void {
  if (
    !values.some((candidate) => candidate.kind === segment.kind && candidate.ref === segment.ref)
  ) {
    values.push(segment)
  }
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//iu.test(value)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
