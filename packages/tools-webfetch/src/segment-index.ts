import { createHash } from 'node:crypto'
import { NodeType, parse, type HTMLElement, type Node } from 'node-html-parser'

export const SEGMENT_KINDS = [
  'body',
  'heading',
  'table',
  'list',
  'footnote',
  'appendix',
  'metadata',
  'navigation',
  'pagination',
  'link',
] as const

export type SegmentKind = (typeof SEGMENT_KINDS)[number]

export interface Segment {
  readonly id: string
  readonly kind: SegmentKind
  readonly byteStart: number
  readonly byteEnd: number
  readonly confidence: number
  readonly recoveryRef: string
  readonly preview?: string
  readonly headingLevel?: number
}

export interface SegmentIndex {
  readonly segments: readonly Segment[]
  readonly byKind: Readonly<Record<SegmentKind, number>>
}

export interface BuildSegmentIndexInput {
  readonly html: string
  readonly snapshotId: string
}

const SKIPPED_TAGS = new Set(['script', 'style', 'noscript', 'template'])
const BODY_TAGS = new Set(['p', 'blockquote', 'pre', 'figcaption', 'dd', 'dt'])
const FOOTNOTE_PATTERN =
  /(?:^|[\s_-])(?:footnotes?|endnotes?|references?)(?:$|[\s_-])|脚注|附注|参考文献/iu
const APPENDIX_PATTERN = /(?:^|[\s_-])(?:appendix|appendices)(?:$|[\s_-])|附录/iu
const PAGINATION_PATTERN =
  /(?:pagination|pager|next[\s_-]*page|previous[\s_-]*page|上一页|下一页)/iu
const PREVIEW_LIMIT = 160

const CONFIDENCE_BY_KIND: Readonly<Record<SegmentKind, number>> = {
  body: 0.86,
  heading: 0.98,
  table: 0.99,
  list: 0.96,
  footnote: 0.94,
  appendix: 0.94,
  metadata: 0.99,
  navigation: 0.95,
  pagination: 0.97,
  link: 0.99,
}

const KIND_ORDER: Readonly<Record<SegmentKind, number>> = {
  metadata: 0,
  navigation: 1,
  pagination: 2,
  heading: 3,
  body: 4,
  table: 5,
  list: 6,
  footnote: 7,
  appendix: 8,
  link: 9,
}

interface WalkContext {
  readonly insideHead: boolean
  readonly insideFootnote: boolean
  readonly insideAppendix: boolean
  readonly insideNavigation: boolean
  readonly insideTableOrList: boolean
}

interface Candidate {
  readonly element: HTMLElement
  readonly kind: SegmentKind
  readonly headingLevel?: number
}

export function buildSegmentIndex(input: BuildSegmentIndexInput): SegmentIndex {
  if (input.html.length === 0) {
    return { segments: [], byKind: emptyKindCounts() }
  }

  const root = parse(input.html)
  const candidates: Candidate[] = []
  const baseContext: WalkContext = {
    insideHead: false,
    insideFootnote: false,
    insideAppendix: false,
    insideNavigation: false,
    insideTableOrList: false,
  }

  walk(root, baseContext, candidates)

  if (!candidates.some((candidate) => candidate.kind === 'body')) {
    const fallback = findBodyFallback(root)
    if (fallback !== undefined) {
      candidates.push({ element: fallback, kind: 'body' })
    }
  }

  const seenIds = new Map<string, number>()
  const segments = candidates
    .map((candidate) => toSegment(input.html, input.snapshotId, candidate, seenIds))
    .filter((segment): segment is Segment => segment !== undefined)
    .sort(compareSegments)

  const byKind = emptyKindCounts()
  for (const segment of segments) {
    byKind[segment.kind] += 1
  }

  return { segments, byKind }
}

export function emptySegmentIndex(): SegmentIndex {
  return { segments: [], byKind: emptyKindCounts() }
}

export function recoverSegmentHtml(html: string, segment: Segment): string {
  const bytes = Buffer.from(html, 'utf8')
  const start = clampByteIndex(segment.byteStart, bytes.byteLength)
  const end = clampByteIndex(segment.byteEnd, bytes.byteLength)
  if (end <= start) {
    return ''
  }
  return bytes.subarray(start, end).toString('utf8')
}

function walk(node: Node, context: WalkContext, candidates: Candidate[]): void {
  for (const child of node.childNodes) {
    if (child.nodeType !== NodeType.ELEMENT_NODE) {
      continue
    }
    const element = child as HTMLElement
    const tag = element.rawTagName?.toLowerCase() ?? ''
    if (SKIPPED_TAGS.has(tag)) {
      continue
    }

    const insideHead = context.insideHead || tag === 'head'
    const metadataKind = insideHead ? metadataKindFor(element, tag) : undefined
    if (metadataKind !== undefined) {
      candidates.push({ element, kind: 'metadata' })
    }

    if (tag === 'head') {
      walk(element, { ...context, insideHead: true }, candidates)
      continue
    }
    if (tag === 'title' || tag === 'meta' || (tag === 'link' && insideHead)) {
      continue
    }

    const regionSignal = elementSignal(element)
    const isFootnote = !insideHead && isFootnoteElement(tag, regionSignal)
    const isAppendix = !insideHead && isAppendixElement(tag, regionSignal)
    const isPagination = !insideHead && tag === 'nav' && isPaginationNav(element, regionSignal)
    const isNavigation =
      !insideHead &&
      !isPagination &&
      (tag === 'nav' || element.getAttribute('role')?.toLowerCase() === 'navigation')
    const isTable = !insideHead && tag === 'table'
    const isList = !insideHead && (tag === 'ul' || tag === 'ol')
    const headingLevel = !insideHead ? headingLevelFor(tag) : undefined

    if (isFootnote) {
      candidates.push({ element, kind: 'footnote' })
    } else if (isAppendix) {
      candidates.push({ element, kind: 'appendix' })
    } else if (isPagination) {
      candidates.push({ element, kind: 'pagination' })
    } else if (isNavigation) {
      candidates.push({ element, kind: 'navigation' })
    } else if (isTable) {
      candidates.push({ element, kind: 'table' })
    } else if (isList) {
      candidates.push({ element, kind: 'list' })
    }

    if (headingLevel !== undefined) {
      candidates.push({ element, kind: 'heading', headingLevel })
    }

    const insideFootnote = context.insideFootnote || isFootnote
    const insideAppendix = context.insideAppendix || isAppendix
    const insideNavigation = context.insideNavigation || isNavigation || isPagination
    const insideTableOrList = context.insideTableOrList || isTable || isList
    const canIndexBody =
      !insideHead &&
      !insideFootnote &&
      !insideAppendix &&
      !insideNavigation &&
      !insideTableOrList &&
      BODY_TAGS.has(tag)
    if (canIndexBody) {
      candidates.push({ element, kind: 'body' })
    }

    if (!insideHead && tag === 'a' && element.getAttribute('href')?.trim()) {
      candidates.push({ element, kind: 'link' })
    }

    walk(
      element,
      {
        insideHead,
        insideFootnote,
        insideAppendix,
        insideNavigation,
        insideTableOrList,
      },
      candidates,
    )
  }
}

function findBodyFallback(root: HTMLElement): HTMLElement | undefined {
  const explicit = root.querySelector('main, article, [role="main"]')
  if (explicit !== null) {
    return explicit
  }
  return root.querySelector('body') ?? undefined
}

function metadataKindFor(element: HTMLElement, tag: string): SegmentKind | undefined {
  if (tag === 'title' || tag === 'meta') {
    return 'metadata'
  }
  if (tag !== 'link') {
    return undefined
  }
  const rel = (element.getAttribute('rel') ?? '').toLowerCase().split(/\s+/u)
  return rel.includes('canonical') ? 'metadata' : undefined
}

function isFootnoteElement(tag: string, signal: string): boolean {
  return ['section', 'aside', 'div', 'footer'].includes(tag) && FOOTNOTE_PATTERN.test(signal)
}

function isAppendixElement(tag: string, signal: string): boolean {
  return ['section', 'aside', 'div', 'article'].includes(tag) && APPENDIX_PATTERN.test(signal)
}

function isPaginationNav(element: HTMLElement, signal: string): boolean {
  if (PAGINATION_PATTERN.test(signal)) {
    return true
  }
  return element
    .querySelectorAll('a')
    .some((anchor) =>
      ['next', 'prev', 'previous'].includes(anchor.getAttribute('rel')?.toLowerCase() ?? ''),
    )
}

function elementSignal(element: HTMLElement): string {
  return normalizeWhitespace(
    [
      element.getAttribute('id') ?? '',
      element.getAttribute('class') ?? '',
      element.getAttribute('aria-label') ?? '',
      element.getAttribute('role') ?? '',
      element.getAttribute('title') ?? '',
    ].join(' '),
  )
}

function headingLevelFor(tag: string): number | undefined {
  const match = /^h([1-6])$/u.exec(tag)
  return match === null ? undefined : Number(match[1])
}

function toSegment(
  html: string,
  snapshotId: string,
  candidate: Candidate,
  seenIds: Map<string, number>,
): Segment | undefined {
  const range = candidate.element.range
  if (!Array.isArray(range) || range.length !== 2) {
    return undefined
  }
  const charStart = Math.max(0, Math.min(html.length, range[0]))
  const charEnd = Math.max(charStart, Math.min(html.length, range[1]))
  if (charEnd <= charStart) {
    return undefined
  }

  const byteStart = Buffer.byteLength(html.slice(0, charStart), 'utf8')
  const byteEnd = Buffer.byteLength(html.slice(0, charEnd), 'utf8')
  if (byteEnd <= byteStart) {
    return undefined
  }

  const id = createSegmentId(snapshotId, candidate.kind, byteStart, byteEnd, seenIds)
  const preview = previewFor(candidate)
  return {
    id,
    kind: candidate.kind,
    byteStart,
    byteEnd,
    confidence: CONFIDENCE_BY_KIND[candidate.kind],
    recoveryRef: `snapshot:${snapshotId}#segment=${id}`,
    ...(preview.length === 0 ? {} : { preview }),
    ...(candidate.headingLevel === undefined ? {} : { headingLevel: candidate.headingLevel }),
  }
}

function createSegmentId(
  snapshotId: string,
  kind: SegmentKind,
  byteStart: number,
  byteEnd: number,
  seenIds: Map<string, number>,
): string {
  const digest = createHash('sha256')
    .update(`${snapshotId}\0${kind}\0${byteStart}\0${byteEnd}`, 'utf8')
    .digest('hex')
    .slice(0, 16)
  const base = `seg_${digest}`
  const count = (seenIds.get(base) ?? 0) + 1
  seenIds.set(base, count)
  return count === 1 ? base : `${base}_${count}`
}

function previewFor(candidate: Candidate): string {
  const { element, kind } = candidate
  let text = normalizeWhitespace(visibleTextOf(element))
  if (text.length === 0) {
    if (kind === 'metadata') {
      text = normalizeWhitespace(
        element.getAttribute('content') ?? element.getAttribute('href') ?? '',
      )
    } else if (kind === 'link') {
      text = normalizeWhitespace(element.getAttribute('href') ?? '')
    }
  }
  return Array.from(text).slice(0, PREVIEW_LIMIT).join('')
}

function visibleTextOf(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return node.text
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return ''
  }
  const element = node as HTMLElement
  if (SKIPPED_TAGS.has(element.rawTagName?.toLowerCase() ?? '')) {
    return ''
  }
  return node.childNodes.map(visibleTextOf).join(' ')
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}

function compareSegments(left: Segment, right: Segment): number {
  if (left.byteStart !== right.byteStart) {
    return left.byteStart - right.byteStart
  }
  if (left.byteEnd !== right.byteEnd) {
    return right.byteEnd - left.byteEnd
  }
  return KIND_ORDER[left.kind] - KIND_ORDER[right.kind]
}

function emptyKindCounts(): Record<SegmentKind, number> {
  return {
    body: 0,
    heading: 0,
    table: 0,
    list: 0,
    footnote: 0,
    appendix: 0,
    metadata: 0,
    navigation: 0,
    pagination: 0,
    link: 0,
  }
}

function clampByteIndex(value: number, byteLength: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.max(0, Math.min(byteLength, Math.floor(value)))
}
