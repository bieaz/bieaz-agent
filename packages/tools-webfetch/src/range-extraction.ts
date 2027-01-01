import type { WebFetchContentKind } from './types.js'

export type StructuredRangeContentKind = WebFetchContentKind
export type StructuredRangeUnit = 'bytes' | 'lines' | 'rows' | 'items'

export type StructuredRangeFailureReason =
  | 'json-path-no-match'
  | 'xml-path-no-match'
  | 'keyword-no-match'
  | 'line-range-out-of-bounds'
  | 'byte-range-out-of-bounds'
  | 'row-range-out-of-bounds'
  | 'item-range-out-of-bounds'
  | 'invalid-path'
  | 'invalid-range'
  | 'empty-extraction'

export interface StructuredRange {
  readonly unit: StructuredRangeUnit
  readonly start: number
  readonly end: number
  readonly total: number
  readonly adjusted: boolean
}

export interface StructuredRangeExtractionInput {
  readonly rawContent: string
  readonly contentKind: StructuredRangeContentKind
  readonly snapshotId: string
  readonly recoveryPrefix?: string
  readonly jsonPath?: string
  readonly xmlPath?: string
  readonly lineStart?: number
  readonly lineEnd?: number
  readonly byteStart?: number
  readonly byteEnd?: number
  readonly keyword?: string
  readonly contextLines?: number
  readonly includeHeader?: boolean
  readonly itemStart?: number
  readonly itemEnd?: number
  readonly fields?: readonly string[]
  readonly maxBytes?: number
}

export interface StructuredRecoveryOutlineItem {
  readonly id: string
  readonly kind: string
  readonly preview?: string
  readonly byteStart: number
  readonly byteEnd: number
  readonly recoveryRef: string
}

export interface StructuredRecoveryRangeHint {
  readonly unit: StructuredRangeUnit
  readonly start: number
  readonly end: number
  readonly total: number
}

export interface StructuredRangeExtractionResult {
  readonly matched: boolean
  readonly text: string
  readonly reason?: StructuredRangeFailureReason
  readonly contentKind: StructuredRangeContentKind
  readonly path?: string
  readonly range?: StructuredRange
  readonly truncated: boolean
  readonly hasMore: boolean
  readonly nextRange?: StructuredRange
  readonly nextItemStart?: number
  readonly recoveryRef?: string
  readonly nextRecoveryRef?: string
  readonly available?: readonly string[]
  readonly availableHeadings?: readonly string[]
  readonly outline?: readonly StructuredRecoveryOutlineItem[]
  readonly ranges?: readonly StructuredRecoveryRangeHint[]
  readonly actionHint?: string
}

export interface TextMatchOccurrence {
  readonly index: number
  readonly length: number
}

export interface CompactSearchIndex {
  readonly text: string
  readonly starts: readonly number[]
  readonly ends: readonly number[]
}

const DEFAULT_MAX_BYTES = 4_000
const MAX_AVAILABLE_ITEMS = 20

export function extractStructuredRange(
  input: StructuredRangeExtractionInput,
): StructuredRangeExtractionResult {
  const maxBytes = normalizeMaxBytes(input.maxBytes)
  if (maxBytes === undefined) {
    return failure(input, 'invalid-range')
  }
  if (hasConflictingSelectors(input)) {
    return failure(input, 'invalid-range')
  }

  if (input.contentKind === 'json') {
    return extractJson(input, maxBytes)
  }
  if (input.contentKind === 'html') {
    if (input.jsonPath !== undefined || input.xmlPath !== undefined) {
      return failure(input, 'invalid-path')
    }
    return extractTextLike(input, maxBytes)
  }
  if (input.contentKind === 'csv') {
    return extractCsv(input, maxBytes)
  }
  if (input.contentKind === 'xml' && input.xmlPath !== undefined) {
    return extractXmlPath(input, maxBytes)
  }
  if (input.contentKind === 'xml' && input.jsonPath !== undefined) {
    return failure(input, 'invalid-path')
  }
  return extractTextLike(input, maxBytes)
}

function extractJson(
  input: StructuredRangeExtractionInput,
  maxBytes: number,
): StructuredRangeExtractionResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(input.rawContent)
  } catch {
    return failure(input, 'invalid-path', { available: [] })
  }

  const pathText = input.jsonPath ?? '$'
  const segments = parseJsonPath(pathText)
  if (segments === undefined) {
    return failure(input, 'invalid-path', { path: pathText, available: jsonKeys(parsed) })
  }
  const resolved = resolveJsonPath(parsed, segments)
  if (!resolved.found) {
    return failure(input, 'json-path-no-match', {
      path: pathText,
      available: jsonKeys(parsed),
    })
  }

  const value = resolved.value
  const fields = normalizeJsonFields(input.fields)
  if (fields === null) {
    return failure(input, 'invalid-range', { path: pathText })
  }
  if (Array.isArray(value)) {
    const start = input.itemStart ?? 0
    const end = input.itemEnd ?? value.length
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > value.length
    ) {
      return failure(input, 'item-range-out-of-bounds', { path: pathText })
    }
    if (start === end) {
      return failure(input, 'empty-extraction', { path: pathText })
    }

    const requested = projectJsonArray(value.slice(start, end), fields)
    if (requested === undefined) {
      return failure(input, 'invalid-range', { path: pathText })
    }
    const fullText = JSON.stringify(requested)
    const pathQuery = `json=${encodeURIComponent(pathText)}`
    if (Buffer.byteLength(fullText, 'utf8') <= maxBytes) {
      const hasMore = end < value.length
      const nextRange = hasMore ? range('items', end, value.length, value.length) : undefined
      return success(input, fullText, {
        path: pathText,
        range: range('items', start, end, value.length),
        truncated: false,
        hasMore,
        recoveryRef: makeRecoveryRef(input, `${pathQuery}&items=${start}-${end}`),
        ...(nextRange === undefined
          ? {}
          : {
              nextRange,
              nextItemStart: nextRange.start,
              nextRecoveryRef: makeRecoveryRef(
                input,
                `${pathQuery}&items=${nextRange.start}-${nextRange.end}`,
              ),
            }),
      })
    }

    let included = 0
    for (let count = 1; count <= requested.length; count++) {
      if (Buffer.byteLength(JSON.stringify(requested.slice(0, count)), 'utf8') > maxBytes) {
        break
      }
      included = count
    }

    if (included === 0) {
      const fitted = truncateUtf8(JSON.stringify(requested[0]), maxBytes)
      const returnedEnd = start + 1
      const hasMore = returnedEnd < value.length
      const nextRange = hasMore
        ? range('items', returnedEnd, value.length, value.length)
        : undefined
      return success(input, fitted.text, {
        path: pathText,
        range: range('items', start, returnedEnd, value.length),
        truncated: true,
        hasMore,
        recoveryRef: makeRecoveryRef(input, `${pathQuery}&items=${start}-${returnedEnd}`),
        ...(nextRange === undefined
          ? {}
          : {
              nextRange,
              nextItemStart: nextRange.start,
              nextRecoveryRef: makeRecoveryRef(
                input,
                `${pathQuery}&items=${nextRange.start}-${nextRange.end}`,
              ),
            }),
      })
    }

    const returnedEnd = start + included
    const hasMore = returnedEnd < value.length
    const nextRange = hasMore ? range('items', returnedEnd, value.length, value.length) : undefined
    return success(input, JSON.stringify(requested.slice(0, included)), {
      path: pathText,
      range: range('items', start, returnedEnd, value.length),
      truncated: true,
      hasMore,
      recoveryRef: makeRecoveryRef(input, `${pathQuery}&items=${start}-${returnedEnd}`),
      ...(nextRange === undefined
        ? {}
        : {
            nextRange,
            nextItemStart: nextRange.start,
            nextRecoveryRef: makeRecoveryRef(
              input,
              `${pathQuery}&items=${nextRange.start}-${nextRange.end}`,
            ),
          }),
    })
  }

  if (input.itemStart !== undefined || input.itemEnd !== undefined) {
    return failure(input, 'item-range-out-of-bounds', { path: pathText })
  }

  let fullText: string
  if (fields === undefined) {
    fullText = scalarText(value)
  } else {
    if (!isRecord(value)) {
      return failure(input, 'invalid-range', { path: pathText })
    }
    fullText = JSON.stringify(projectJsonObject(value, fields)) ?? ''
  }
  const recoveryRef = makeRecoveryRef(input, `json=${encodeURIComponent(pathText)}`)
  if (Buffer.byteLength(fullText, 'utf8') <= maxBytes) {
    return success(input, fullText, {
      path: pathText,
      truncated: false,
      hasMore: false,
      recoveryRef,
    })
  }
  const fitted = truncateUtf8(fullText, maxBytes)
  return success(input, fitted.text, {
    path: pathText,
    truncated: true,
    hasMore: true,
    recoveryRef,
  })
}

function extractTextLike(
  input: StructuredRangeExtractionInput,
  maxBytes: number,
): StructuredRangeExtractionResult {
  if (input.jsonPath !== undefined || input.xmlPath !== undefined) {
    return failure(input, 'invalid-path')
  }
  const lines = lineRecords(input.rawContent)
  if (input.keyword !== undefined) {
    return extractKeyword(input, lines, maxBytes)
  }
  if (
    input.byteStart !== undefined ||
    input.byteEnd !== undefined ||
    (input.lineStart === undefined && input.lineEnd === undefined)
  ) {
    return extractByteRange(input, maxBytes)
  }
  const start = input.lineStart ?? 1
  const end = input.lineEnd ?? start
  return extractLineWindow(input, lines, start, end, maxBytes)
}

function extractByteRange(
  input: StructuredRangeExtractionInput,
  maxBytes: number,
): StructuredRangeExtractionResult {
  const raw = input.rawContent
  const totalBytes = Buffer.byteLength(raw, 'utf8')
  const requestedStart = input.byteStart ?? 0
  const requestedEnd = input.byteEnd ?? totalBytes

  if (
    !Number.isInteger(requestedStart) ||
    !Number.isInteger(requestedEnd) ||
    requestedStart < 0 ||
    requestedStart > requestedEnd
  ) {
    return failure(input, 'invalid-range')
  }
  if (requestedEnd > totalBytes) {
    return failure(input, 'byte-range-out-of-bounds')
  }

  const boundaries = utf8Boundaries(raw)
  const start = boundaries.find((boundary) => boundary >= requestedStart)
  const end = [...boundaries].reverse().find((boundary) => boundary <= requestedEnd)
  if (start === undefined || end === undefined || start >= end) {
    return failure(input, 'empty-extraction')
  }

  const adjusted = start !== requestedStart || end !== requestedEnd
  const selected = sliceUtf8Bytes(raw, start, end)
  const fitted = truncateUtf8(selected, maxBytes)
  const returnedBytes = Buffer.byteLength(fitted.text, 'utf8')
  const hasMore = returnedBytes < end - start
  const nextRange = hasMore
    ? range('bytes', start + returnedBytes, end, totalBytes, false)
    : undefined

  return success(input, fitted.text, {
    range: range('bytes', start, end, totalBytes, adjusted),
    truncated: hasMore,
    hasMore,
    recoveryRef: makeRecoveryRef(input, `bytes=${start}-${end}`),
    ...(nextRange === undefined
      ? {}
      : {
          nextRange,
          nextRecoveryRef: makeRecoveryRef(input, `bytes=${nextRange.start}-${nextRange.end}`),
        }),
  })
}

function extractLineWindow(
  input: StructuredRangeExtractionInput,
  lines: readonly LineRecord[],
  start: number,
  end: number,
  maxBytes: number,
): StructuredRangeExtractionResult {
  if (lines.length === 0) {
    return failure(input, 'empty-extraction')
  }
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 1 ||
    end < start ||
    end > lines.length
  ) {
    return failure(input, 'line-range-out-of-bounds')
  }

  const selected = lines.slice(start - 1, end)
  const fullText = selected.map((line) => line.text).join('\n')
  if (Buffer.byteLength(fullText, 'utf8') <= maxBytes) {
    return success(input, fullText, {
      range: range('lines', start, end, lines.length),
      truncated: false,
      hasMore: false,
      recoveryRef: makeRecoveryRef(input, `lines=${start}-${end}`),
    })
  }

  let text = ''
  let included = 0
  for (const line of selected) {
    const candidate = included === 0 ? line.text : `${text}\n${line.text}`
    if (Buffer.byteLength(candidate, 'utf8') > maxBytes) {
      break
    }
    text = candidate
    included++
  }

  if (included === 0) {
    const first = selected[0]
    if (first === undefined) {
      return failure(input, 'empty-extraction')
    }
    const fitted = truncateUtf8(first.text, maxBytes)
    const returnedBytes = Buffer.byteLength(fitted.text, 'utf8')
    const nextByteStart = first.startByte + returnedBytes
    const hasMoreInside = nextByteStart < first.contentEndByte
    const hasMore = hasMoreInside || start < end
    const nextRange = hasMoreInside
      ? range(
          'bytes',
          nextByteStart,
          first.contentEndByte,
          Buffer.byteLength(input.rawContent, 'utf8'),
          false,
        )
      : start < end
        ? range('lines', start + 1, end, lines.length)
        : undefined
    return success(input, fitted.text, {
      range: range('lines', start, start, lines.length),
      truncated: hasMore,
      hasMore,
      recoveryRef: makeRecoveryRef(input, `lines=${start}-${start}`),
      ...(nextRange === undefined
        ? {}
        : {
            nextRange,
            nextRecoveryRef:
              nextRange.unit === 'bytes'
                ? makeRecoveryRef(input, `bytes=${nextRange.start}-${nextRange.end}`)
                : makeRecoveryRef(input, `lines=${nextRange.start}-${nextRange.end}`),
          }),
    })
  }

  const returnedEnd = start + included - 1
  const hasMore = returnedEnd < end
  const nextRange = hasMore ? range('lines', returnedEnd + 1, end, lines.length) : undefined
  return success(input, text, {
    range: range('lines', start, returnedEnd, lines.length),
    truncated: true,
    hasMore,
    recoveryRef: makeRecoveryRef(input, `lines=${start}-${returnedEnd}`),
    ...(nextRange === undefined
      ? {}
      : {
          nextRange,
          nextRecoveryRef: makeRecoveryRef(input, `lines=${nextRange.start}-${nextRange.end}`),
        }),
  })
}

function extractKeyword(
  input: StructuredRangeExtractionInput,
  lines: readonly LineRecord[],
  maxBytes: number,
): StructuredRangeExtractionResult {
  const keyword = input.keyword ?? ''
  if (keyword.length === 0) {
    return failure(input, 'invalid-range')
  }
  const contextLines = input.contextLines ?? 2
  if (!Number.isInteger(contextLines) || contextLines < 0) {
    return failure(input, 'invalid-range')
  }

  const match = findKeywordMatch(input.rawContent, keyword)
  if (match === undefined) {
    return failure(input, 'keyword-no-match')
  }
  const matchLine =
    lines.find((line) => match.index >= line.charStart && match.index < line.charEnd) ??
    lines.find((line) => match.index <= line.charEnd)
  if (matchLine === undefined) {
    return failure(input, 'keyword-no-match')
  }

  const start = Math.max(1, matchLine.number - contextLines)
  const end = Math.min(lines.length, matchLine.number + contextLines)
  const selectedText = lines
    .slice(start - 1, end)
    .map((line) => line.text)
    .join('\n')
  if (Buffer.byteLength(selectedText, 'utf8') > maxBytes) {
    return extractKeywordByteWindow(input, match.index, match.length, maxBytes)
  }
  return extractLineWindow(input, lines, start, end, maxBytes)
}

interface KeywordMatch {
  readonly index: number
  readonly length: number
}

function findKeywordMatch(raw: string, keyword: string): KeywordMatch | undefined {
  const loweredRaw = raw.toLocaleLowerCase()
  const loweredKeyword = keyword.toLocaleLowerCase()
  const direct =
    loweredRaw.length === raw.length ? loweredRaw.indexOf(loweredKeyword) : raw.indexOf(keyword)
  if (direct >= 0) {
    return { index: direct, length: keyword.length }
  }

  const compact = buildCompactSearchIndex(raw)
  const compactKeyword = compactSearchText(keyword)
  if (compactKeyword.length === 0) {
    return undefined
  }
  const position = compact.text.indexOf(compactKeyword)
  if (position < 0) {
    return undefined
  }
  const start = compact.starts[position]
  const end = compact.ends[position + compactKeyword.length - 1]
  if (start === undefined || end === undefined) {
    return undefined
  }
  return { index: start, length: Math.max(1, end - start) }
}

export function findTextOccurrences(
  raw: string,
  query: string,
  limit = Number.POSITIVE_INFINITY,
  compactIndex?: CompactSearchIndex,
): readonly TextMatchOccurrence[] {
  const compactQuery = compactSearchText(query)
  const maxMatches = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : Number.POSITIVE_INFINITY
  if (compactQuery.length === 0 || maxMatches === 0) {
    return []
  }
  const compact = compactIndex ?? buildCompactSearchIndex(raw)
  const matches: TextMatchOccurrence[] = []
  let from = 0
  while (matches.length < maxMatches) {
    const position = compact.text.indexOf(compactQuery, from)
    if (position < 0) {
      break
    }
    const start = compact.starts[position]
    const end = compact.ends[position + compactQuery.length - 1]
    if (start === undefined || end === undefined) {
      break
    }
    matches.push({ index: start, length: Math.max(1, end - start) })
    from = position + compactQuery.length
  }
  return matches
}

function compactSearchText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\p{P}]/gu, '')
}

export function buildCompactSearchIndex(raw: string): CompactSearchIndex {
  const chars: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let offset = 0
  for (const character of raw) {
    const codePoint = character.codePointAt(0) ?? 0
    const normalized =
      codePoint < 0x80
        ? (ASCII_COMPACT_MAP[codePoint] ?? '')
        : character
            .normalize('NFKC')
            .toLocaleLowerCase()
            .replace(/[\s\p{P}]/gu, '')
    for (const output of normalized) {
      chars.push(output)
      starts.push(offset)
      ends.push(offset + character.length)
    }
    offset += character.length
  }
  return { text: chars.join(''), starts, ends }
}

const ASCII_COMPACT_MAP: readonly string[] = Array.from({ length: 0x80 }, (_, codePoint) =>
  String.fromCharCode(codePoint)
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\p{P}]/gu, ''),
)

function extractKeywordByteWindow(
  input: StructuredRangeExtractionInput,
  matchIndex: number,
  keywordLength: number,
  maxBytes: number,
): StructuredRangeExtractionResult {
  const raw = input.rawContent
  const totalBytes = Buffer.byteLength(raw, 'utf8')
  const matchStartByte = Buffer.byteLength(raw.slice(0, matchIndex), 'utf8')
  const matchEndByte = Math.min(
    totalBytes,
    matchStartByte + Buffer.byteLength(raw.slice(matchIndex, matchIndex + keywordLength), 'utf8'),
  )
  const boundaries = utf8Boundaries(raw)
  const desiredStart = Math.max(0, matchStartByte - Math.floor(maxBytes * 0.4))
  const desiredEnd = Math.min(totalBytes, desiredStart + maxBytes)
  let start = boundaries.find((boundary) => boundary >= desiredStart) ?? 0
  if (start > matchStartByte) {
    start = matchStartByte
  }
  let end = [...boundaries].reverse().find((boundary) => boundary <= desiredEnd) ?? totalBytes
  if (end < matchEndByte) {
    end =
      [...boundaries]
        .reverse()
        .find((boundary) => boundary <= Math.min(totalBytes, start + maxBytes)) ?? start
  }
  if (end <= start) {
    return failure(input, 'empty-extraction')
  }
  const adjusted = start !== desiredStart || end !== desiredEnd
  const text = sliceUtf8Bytes(raw, start, end)
  const hasMore = end < totalBytes
  const nextRange = hasMore ? range('bytes', end, totalBytes, totalBytes) : undefined
  return success(input, text, {
    range: range('bytes', start, end, totalBytes, adjusted),
    truncated: true,
    hasMore,
    recoveryRef: makeRecoveryRef(input, `bytes=${start}-${end}`),
    ...(nextRange === undefined
      ? {}
      : {
          nextRange,
          nextRecoveryRef: makeRecoveryRef(input, `bytes=${nextRange.start}-${nextRange.end}`),
        }),
  })
}

function extractCsv(
  input: StructuredRangeExtractionInput,
  maxBytes: number,
): StructuredRangeExtractionResult {
  if (
    input.jsonPath !== undefined ||
    input.xmlPath !== undefined ||
    input.byteStart !== undefined ||
    input.byteEnd !== undefined ||
    input.keyword !== undefined
  ) {
    return failure(input, 'invalid-range')
  }

  const records = parseCsvRecords(input.rawContent)
  if (records.length === 0) {
    return failure(input, 'empty-extraction')
  }
  const start = input.lineStart ?? 1
  const end = input.lineEnd ?? (input.lineStart !== undefined ? start : records.length)
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 1 ||
    end < start ||
    end > records.length
  ) {
    return failure(input, 'row-range-out-of-bounds')
  }

  const selected = records.slice(start - 1, end)
  const includeHeader = input.includeHeader === true && start > 1
  const header = includeHeader ? records[0] : undefined
  const buildText = (rows: readonly CsvRecord[]): string =>
    [header?.text, ...rows.map((row) => row.text)]
      .filter((value): value is string => value !== undefined)
      .join('\n')
  const recovery = `rows=${start}-${end}${includeHeader ? '&header=1' : ''}`
  const fullText = buildText(selected)

  if (Buffer.byteLength(fullText, 'utf8') <= maxBytes) {
    return success(input, fullText, {
      range: range('rows', start, end, records.length),
      truncated: false,
      hasMore: false,
      recoveryRef: makeRecoveryRef(input, recovery),
    })
  }

  let text = header?.text ?? ''
  let included = 0
  for (const record of selected) {
    const candidate = text.length === 0 ? record.text : `${text}\n${record.text}`
    if (Buffer.byteLength(candidate, 'utf8') > maxBytes) {
      break
    }
    text = candidate
    included++
  }

  if (included === 0) {
    const first = selected[0]
    if (first === undefined) {
      return failure(input, 'empty-extraction')
    }
    const firstText = buildText([first])
    const fitted = truncateUtf8(firstText, maxBytes)
    const returnedBytes = Buffer.byteLength(fitted.text, 'utf8')
    const headerBytes = header === undefined ? 0 : Buffer.byteLength(`${header.text}\n`, 'utf8')
    const nextByteStart = first.startByte + Math.max(0, returnedBytes - headerBytes)
    const hasMoreInside = nextByteStart < first.endByte
    const hasMore = hasMoreInside || start < end
    const nextRange = hasMoreInside
      ? range(
          'bytes',
          nextByteStart,
          first.endByte,
          Buffer.byteLength(input.rawContent, 'utf8'),
          false,
        )
      : start < end
        ? range('rows', start + 1, end, records.length)
        : undefined
    return success(input, fitted.text, {
      range: range('rows', start, start, records.length),
      truncated: hasMore,
      hasMore,
      recoveryRef: makeRecoveryRef(
        input,
        `rows=${start}-${start}${includeHeader ? '&header=1' : ''}`,
      ),
      ...(nextRange === undefined
        ? {}
        : {
            nextRange,
            nextRecoveryRef:
              nextRange.unit === 'bytes'
                ? makeRecoveryRef(input, `bytes=${nextRange.start}-${nextRange.end}`)
                : makeRecoveryRef(
                    input,
                    `rows=${nextRange.start}-${nextRange.end}${includeHeader ? '&header=1' : ''}`,
                  ),
          }),
    })
  }

  const returnedEnd = start + included - 1
  const hasMore = returnedEnd < end
  const nextRange = hasMore ? range('rows', returnedEnd + 1, end, records.length) : undefined
  return success(input, text, {
    range: range('rows', start, returnedEnd, records.length),
    truncated: true,
    hasMore,
    recoveryRef: makeRecoveryRef(
      input,
      `rows=${start}-${returnedEnd}${includeHeader ? '&header=1' : ''}`,
    ),
    ...(nextRange === undefined
      ? {}
      : {
          nextRange,
          nextRecoveryRef: makeRecoveryRef(
            input,
            `rows=${nextRange.start}-${nextRange.end}${includeHeader ? '&header=1' : ''}`,
          ),
        }),
  })
}

function extractXmlPath(
  input: StructuredRangeExtractionInput,
  maxBytes: number,
): StructuredRangeExtractionResult {
  if (
    input.jsonPath !== undefined ||
    input.lineStart !== undefined ||
    input.lineEnd !== undefined ||
    input.byteStart !== undefined ||
    input.byteEnd !== undefined ||
    input.keyword !== undefined ||
    input.itemStart !== undefined ||
    input.itemEnd !== undefined
  ) {
    return failure(input, 'invalid-range')
  }
  const pathText = input.xmlPath ?? ''
  const segments = parseXmlPath(pathText)
  if (segments === undefined) {
    return failure(input, 'invalid-path', { path: pathText })
  }

  const roots = parseXmlTree(input.rawContent)
  let candidates = roots
  let selected: XmlNode | undefined
  for (const segment of segments) {
    const matches = candidates.filter((node) => node.localName === segment.name)
    const node = matches[segment.index]
    if (node === undefined) {
      return failure(input, 'xml-path-no-match', {
        path: pathText,
        available: uniqueStrings(candidates.map((candidate) => candidate.localName)),
      })
    }
    selected = node
    candidates = node.children
  }
  if (selected === undefined) {
    return failure(input, 'invalid-path', { path: pathText })
  }

  const text = input.rawContent.slice(selected.start, selected.end)
  const totalBytes = Buffer.byteLength(input.rawContent, 'utf8')
  const byteStart = Buffer.byteLength(input.rawContent.slice(0, selected.start), 'utf8')
  const byteEnd = byteStart + Buffer.byteLength(text, 'utf8')
  const recoveryRef = makeRecoveryRef(input, `xml=${encodeURIComponent(pathText)}`)
  const fitted = truncateUtf8(text, maxBytes)
  const returnedBytes = Buffer.byteLength(fitted.text, 'utf8')
  const hasMore = returnedBytes < byteEnd - byteStart
  const nextRange = hasMore
    ? range('bytes', byteStart + returnedBytes, byteEnd, totalBytes, false)
    : undefined

  return success(input, fitted.text, {
    path: pathText,
    range: range('bytes', byteStart, byteEnd, totalBytes),
    truncated: hasMore,
    hasMore,
    recoveryRef,
    ...(nextRange === undefined
      ? {}
      : {
          nextRange,
          nextRecoveryRef: makeRecoveryRef(input, `bytes=${nextRange.start}-${nextRange.end}`),
        }),
  })
}

interface LineRecord {
  readonly number: number
  readonly text: string
  readonly startByte: number
  readonly contentEndByte: number
  readonly endByte: number
  readonly charStart: number
  readonly charEnd: number
}

interface CsvRecord {
  readonly number: number
  readonly text: string
  readonly startByte: number
  readonly endByte: number
}

interface XmlNode {
  readonly name: string
  readonly localName: string
  readonly start: number
  readonly end: number
  readonly contentStart: number
  readonly contentEnd: number
  readonly children: readonly XmlNode[]
}

interface XmlPathSegment {
  readonly name: string
  readonly index: number
}

function hasConflictingSelectors(input: StructuredRangeExtractionInput): boolean {
  const line = input.lineStart !== undefined || input.lineEnd !== undefined
  const byte = input.byteStart !== undefined || input.byteEnd !== undefined
  const keyword = input.keyword !== undefined
  const json = input.jsonPath !== undefined
  const xml = input.xmlPath !== undefined
  const item = input.itemStart !== undefined || input.itemEnd !== undefined
  const fields = input.fields !== undefined

  if ([line, byte, keyword].filter(Boolean).length > 1) {
    return true
  }
  if (input.contentKind === 'json') {
    return line || byte || keyword || xml
  }
  if (fields) {
    return true
  }
  if (item) {
    return true
  }
  if (input.contentKind === 'csv') {
    return json || xml
  }
  if (input.contentKind === 'xml') {
    return json || (xml && (line || byte || keyword))
  }
  return json || xml
}

function parseJsonPath(path: string): readonly (string | number)[] | undefined {
  if (path === '' || path === '$') {
    return []
  }
  if (!path.startsWith('$')) {
    return undefined
  }
  const segments: Array<string | number> = []
  let index = 1
  while (index < path.length) {
    const character = path[index]
    if (character === '.') {
      index++
      const start = index
      while (index < path.length && path[index] !== '.' && path[index] !== '[') {
        index++
      }
      const key = path.slice(start, index)
      if (key.length === 0) {
        return undefined
      }
      segments.push(key)
      continue
    }
    if (character === '[') {
      const close = path.indexOf(']', index + 1)
      if (close < 0) {
        return undefined
      }
      const token = path.slice(index + 1, close).trim()
      if (/^\d+$/u.test(token)) {
        segments.push(Number.parseInt(token, 10))
      } else if (
        (token.startsWith("'") && token.endsWith("'")) ||
        (token.startsWith('"') && token.endsWith('"'))
      ) {
        segments.push(token.slice(1, -1).replace(/\\(['"\\])/gu, '$1'))
      } else {
        return undefined
      }
      index = close + 1
      continue
    }
    return undefined
  }
  return segments
}

function resolveJsonPath(
  root: unknown,
  segments: readonly (string | number)[],
): { readonly found: true; readonly value: unknown } | { readonly found: false } {
  let current = root
  for (const segment of segments) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || segment < 0 || segment >= current.length) {
        return { found: false }
      }
      current = current[segment]
    } else {
      if (!isRecord(current) || !Object.hasOwn(current, segment)) {
        return { found: false }
      }
      current = current[segment]
    }
  }
  return { found: true, value: current }
}

function normalizeJsonFields(value: unknown): readonly string[] | null | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!Array.isArray(value)) {
    return null
  }
  const fields: string[] = []
  for (const field of value) {
    if (typeof field !== 'string' || field.length === 0) {
      return null
    }
    if (!fields.includes(field)) {
      fields.push(field)
    }
  }
  return fields
}

function projectJsonArray(
  items: readonly unknown[],
  fields: readonly string[] | undefined,
): readonly unknown[] | undefined {
  if (fields === undefined) {
    return items
  }
  const projected: Record<string, unknown>[] = []
  for (const item of items) {
    if (!isRecord(item)) {
      return undefined
    }
    projected.push(projectJsonObject(item, fields))
  }
  return projected
}

function projectJsonObject(
  value: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): Record<string, unknown> {
  const projected: Record<string, unknown> = {}
  for (const field of fields) {
    if (Object.hasOwn(value, field)) {
      projected[field] = value[field]
    }
  }
  return projected
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (value === null) {
    return 'null'
  }
  if (typeof value === 'object') {
    return JSON.stringify(value) ?? ''
  }
  return String(value)
}

function jsonKeys(value: unknown): readonly string[] {
  if (Array.isArray(value)) {
    return Array.from({ length: Math.min(value.length, MAX_AVAILABLE_ITEMS) }, (_, index) =>
      String(index),
    )
  }
  if (isRecord(value)) {
    return Object.keys(value).slice(0, MAX_AVAILABLE_ITEMS)
  }
  return []
}

function lineRecords(raw: string): readonly LineRecord[] {
  const records: LineRecord[] = []
  let charStart = 0
  let startByte = 0
  let lineNumber = 1
  for (let index = 0; index <= raw.length; index++) {
    if (index !== raw.length && raw[index] !== '\n') {
      continue
    }
    const rawLine = raw.slice(charStart, index)
    const text = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const rawLineBytes = Buffer.byteLength(rawLine, 'utf8')
    const contentEndByte = startByte + Buffer.byteLength(text, 'utf8')
    const hasNewline = index < raw.length
    records.push({
      number: lineNumber,
      text,
      startByte,
      contentEndByte,
      endByte: startByte + rawLineBytes + (hasNewline ? 1 : 0),
      charStart,
      charEnd: charStart + text.length,
    })
    charStart = index + 1
    startByte += rawLineBytes + (hasNewline ? 1 : 0)
    lineNumber++
  }
  return records
}

function parseCsvRecords(raw: string): readonly CsvRecord[] {
  if (raw.length === 0) {
    return []
  }
  const records: CsvRecord[] = []
  let index = 0
  let byteOffset = 0
  let recordStartChar = 0
  let recordStartByte = 0
  let inQuotes = false

  while (index < raw.length) {
    const codePoint = raw.codePointAt(index)
    if (codePoint === undefined) {
      break
    }
    const character = String.fromCodePoint(codePoint)
    if (character === '"') {
      if (inQuotes && raw[index + 1] === '"') {
        index += 2
        byteOffset += 2
        continue
      }
      inQuotes = !inQuotes
      index++
      byteOffset++
      continue
    }
    if (character === '\n' && !inQuotes) {
      const rawRecord = raw.slice(recordStartChar, index)
      const text = rawRecord.endsWith('\r') ? rawRecord.slice(0, -1) : rawRecord
      records.push({
        number: records.length + 1,
        text,
        startByte: recordStartByte,
        endByte: byteOffset + 1,
      })
      index++
      byteOffset++
      recordStartChar = index
      recordStartByte = byteOffset
      continue
    }
    const characterBytes = Buffer.byteLength(character, 'utf8')
    index += character.length
    byteOffset += characterBytes
  }

  if (recordStartChar < raw.length) {
    const rawRecord = raw.slice(recordStartChar)
    const text = rawRecord.endsWith('\r') ? rawRecord.slice(0, -1) : rawRecord
    records.push({
      number: records.length + 1,
      text,
      startByte: recordStartByte,
      endByte: byteOffset,
    })
  }
  return records
}

function parseXmlPath(path: string): readonly XmlPathSegment[] | undefined {
  if (!path.startsWith('/')) {
    return undefined
  }
  const parts = path.slice(1).split('/')
  if (parts.length === 0 || parts.some((part) => part.length === 0)) {
    return undefined
  }
  const parsed: XmlPathSegment[] = []
  for (const part of parts) {
    const match = /^([^[\]]+)(?:\[(\d+)\])?$/u.exec(part)
    if (match === null) {
      return undefined
    }
    const name = match[1]
    const index = match[2] === undefined ? 0 : Number.parseInt(match[2], 10)
    if (name === undefined || !Number.isInteger(index) || index < 0) {
      return undefined
    }
    parsed.push({ name, index })
  }
  return parsed
}

function parseXmlTree(raw: string): readonly XmlNode[] {
  const roots: MutableXmlNode[] = []
  const stack: MutableXmlNode[] = []
  let index = 0

  while (index < raw.length) {
    const open = raw.indexOf('<', index)
    if (open < 0) {
      break
    }
    if (raw.startsWith('<!--', open)) {
      const close = raw.indexOf('-->', open + 4)
      index = close < 0 ? raw.length : close + 3
      continue
    }
    if (raw.startsWith('<![CDATA[', open)) {
      const close = raw.indexOf(']]>', open + 9)
      index = close < 0 ? raw.length : close + 3
      continue
    }
    if (raw.startsWith('<?', open)) {
      const close = raw.indexOf('?>', open + 2)
      index = close < 0 ? raw.length : close + 2
      continue
    }
    if (raw.startsWith('<!', open)) {
      const close = raw.indexOf('>', open + 2)
      index = close < 0 ? raw.length : close + 1
      continue
    }

    const close = findTagEnd(raw, open + 1)
    if (close < 0) {
      break
    }
    const tag = raw.slice(open, close + 1)
    const closing = tag.startsWith('</')
    const selfClosing = !closing && /\/\s*>$/u.test(tag)
    const nameMatch = /^<\/?\s*([^\s/>]+)/u.exec(tag)
    const name = nameMatch?.[1]
    if (name === undefined) {
      index = close + 1
      continue
    }
    const localName = name.includes(':') ? (name.split(':').pop() ?? name) : name
    if (closing) {
      for (let stackIndex = stack.length - 1; stackIndex >= 0; stackIndex--) {
        const node = stack[stackIndex]
        if (node !== undefined && node.name === name) {
          node.end = close + 1
          node.contentEnd = open
          stack.splice(stackIndex)
          break
        }
      }
    } else {
      const node: MutableXmlNode = {
        name,
        localName,
        start: open,
        end: close + 1,
        contentStart: close + 1,
        contentEnd: close + 1,
        children: [],
      }
      const parent = stack.at(-1)
      if (parent === undefined) {
        roots.push(node)
      } else {
        parent.children.push(node)
      }
      if (!selfClosing) {
        stack.push(node)
      }
    }
    index = close + 1
  }

  const finalize = (node: MutableXmlNode): XmlNode => {
    const end = node.end <= node.start ? raw.length : node.end
    return {
      name: node.name,
      localName: node.localName,
      start: node.start,
      end,
      contentStart: node.contentStart,
      contentEnd: node.contentEnd <= node.contentStart ? end : node.contentEnd,
      children: node.children.map(finalize),
    }
  }
  return roots.map(finalize)
}

interface MutableXmlNode {
  readonly name: string
  readonly localName: string
  readonly start: number
  end: number
  readonly contentStart: number
  contentEnd: number
  readonly children: MutableXmlNode[]
}

function findTagEnd(raw: string, start: number): number {
  let quote: '"' | "'" | undefined
  for (let index = start; index < raw.length; index++) {
    const character = raw[index]
    if (quote !== undefined) {
      if (character === quote) {
        quote = undefined
      }
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (character === '>') {
      return index
    }
  }
  return -1
}

function normalizeMaxBytes(value: number | undefined): number | undefined {
  if (value === undefined) {
    return DEFAULT_MAX_BYTES
  }
  if (!Number.isFinite(value) || value < 1) {
    return undefined
  }
  return Math.floor(value)
}

function range(
  unit: StructuredRangeUnit,
  start: number,
  end: number,
  total: number,
  adjusted = false,
): StructuredRange {
  return { unit, start, end, total, adjusted }
}

function utf8Boundaries(value: string): readonly number[] {
  const boundaries = [0]
  let offset = 0
  for (const character of value) {
    offset += Buffer.byteLength(character, 'utf8')
    boundaries.push(offset)
  }
  return boundaries
}

function sliceUtf8Bytes(value: string, start: number, end: number): string {
  return Buffer.from(value, 'utf8').subarray(start, end).toString('utf8')
}

function truncateUtf8(
  value: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) {
    return { text: value, truncated: false }
  }
  if (maxBytes <= 0) {
    return { text: '', truncated: value.length > 0 }
  }
  let bytes = 0
  let text = ''
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    if (bytes + characterBytes > maxBytes) {
      break
    }
    bytes += characterBytes
    text += character
  }
  return { text, truncated: true }
}

function failure(
  input: StructuredRangeExtractionInput,
  reason: StructuredRangeFailureReason,
  options: { readonly path?: string; readonly available?: readonly string[] } = {},
): StructuredRangeExtractionResult {
  return {
    matched: false,
    text: '',
    reason,
    contentKind: input.contentKind,
    truncated: false,
    hasMore: false,
    ...(options.path === undefined ? {} : { path: options.path }),
    ...(options.available === undefined
      ? {}
      : { available: options.available.slice(0, MAX_AVAILABLE_ITEMS) }),
  }
}

function success(
  input: StructuredRangeExtractionInput,
  text: string,
  extras: {
    readonly path?: string
    readonly range?: StructuredRange
    readonly truncated: boolean
    readonly hasMore: boolean
    readonly nextRange?: StructuredRange
    readonly nextItemStart?: number
    readonly recoveryRef?: string
    readonly nextRecoveryRef?: string
    readonly available?: readonly string[]
  },
): StructuredRangeExtractionResult {
  return {
    matched: true,
    text,
    contentKind: input.contentKind,
    truncated: extras.truncated,
    hasMore: extras.hasMore,
    ...(extras.path === undefined ? {} : { path: extras.path }),
    ...(extras.range === undefined ? {} : { range: extras.range }),
    ...(extras.nextRange === undefined ? {} : { nextRange: extras.nextRange }),
    ...(extras.nextItemStart === undefined ? {} : { nextItemStart: extras.nextItemStart }),
    ...(extras.recoveryRef === undefined ? {} : { recoveryRef: extras.recoveryRef }),
    ...(extras.nextRecoveryRef === undefined ? {} : { nextRecoveryRef: extras.nextRecoveryRef }),
    ...(extras.available === undefined
      ? {}
      : { available: extras.available.slice(0, MAX_AVAILABLE_ITEMS) }),
  }
}

function makeRecoveryRef(input: StructuredRangeExtractionInput, suffix: string): string {
  return `${input.recoveryPrefix ?? `snapshot:${input.snapshotId}`}#${suffix}`
}

function uniqueStrings(values: readonly string[]): readonly string[] {
  return [...new Set(values)].slice(0, MAX_AVAILABLE_ITEMS)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
