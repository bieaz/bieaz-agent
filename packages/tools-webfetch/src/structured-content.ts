import type { StructuredContentSummary, WebFetchContentKind } from './types.js'

const MAX_PROJECTED_TEXT_BYTES = 1_000_000
const MAX_SUMMARY_KEYS = 20
const MAX_HEADER_BYTES = 200

export interface StructuredContentProjection {
  readonly kind: WebFetchContentKind
  readonly text: string
  readonly summary?: StructuredContentSummary
  readonly valid: boolean
  readonly parseError?: string
}

export function detectContentKind(contentType?: string): WebFetchContentKind {
  const baseType = contentType?.split(';')[0]?.trim().toLowerCase()
  if (!baseType) {
    return 'html'
  }
  if (baseType === 'text/html' || baseType === 'application/xhtml+xml') {
    return 'html'
  }
  if (baseType === 'application/json' || baseType.endsWith('+json')) {
    return 'json'
  }
  if (baseType === 'application/xml' || baseType === 'text/xml' || baseType.endsWith('+xml')) {
    return 'xml'
  }
  if (baseType === 'text/csv') {
    return 'csv'
  }
  if (baseType === 'text/plain') {
    return 'text'
  }
  return 'html'
}

export function projectStructuredContent(
  kind: WebFetchContentKind,
  body: string,
): StructuredContentProjection {
  if (kind === 'html') {
    return { kind, text: '', valid: true }
  }
  if (kind === 'json') {
    return projectJson(body)
  }
  const text = clampText(body)
  if (kind === 'csv') {
    const firstLine = body.split(/\r?\n/u, 1)[0] ?? ''
    return {
      kind,
      text,
      valid: true,
      summary: {
        kind: 'csv',
        lineCount: countLines(body),
        ...(firstLine.length === 0 ? {} : { header: truncateUtf8(firstLine, MAX_HEADER_BYTES) }),
      },
    }
  }
  if (kind === 'xml') {
    const rootTag = /<([A-Za-z_][\w:.-]*)/u.exec(body)?.[1]
    return {
      kind,
      text,
      valid: true,
      summary: {
        kind: 'xml',
        lineCount: countLines(body),
        ...(rootTag === undefined ? {} : { rootTag }),
      },
    }
  }
  return {
    kind: 'text',
    text,
    valid: true,
    summary: {
      kind: 'text',
      lineCount: countLines(body),
    },
  }
}

function projectJson(body: string): StructuredContentProjection {
  try {
    const parsed: unknown = JSON.parse(body)
    const text = JSON.stringify(parsed, null, 2) ?? ''
    return {
      kind: 'json',
      text: clampText(text),
      valid: true,
      summary: {
        kind: 'json',
        ...jsonShape(parsed),
      },
    }
  } catch (error) {
    return {
      kind: 'json',
      text: '',
      valid: false,
      parseError: error instanceof Error ? error.message : String(error),
    }
  }
}

function jsonShape(
  value: unknown,
): Pick<StructuredContentSummary, 'rootType' | 'keys' | 'itemCount'> {
  if (Array.isArray(value)) {
    return { rootType: 'array', itemCount: value.length }
  }
  if (typeof value === 'object' && value !== null) {
    return {
      rootType: 'object',
      keys: Object.keys(value).slice(0, MAX_SUMMARY_KEYS),
    }
  }
  return { rootType: 'value' }
}

function countLines(value: string): number {
  if (value.length === 0) {
    return 0
  }
  return value.split(/\r?\n/u).length
}

function clampText(value: string): string {
  if (Buffer.byteLength(value, 'utf8') <= MAX_PROJECTED_TEXT_BYTES) {
    return value
  }
  return truncateUtf8(value, MAX_PROJECTED_TEXT_BYTES)
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return ''
  }
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) {
    return value
  }
  let bytes = 0
  let output = ''
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    if (bytes + characterBytes > maxBytes) {
      break
    }
    output += character
    bytes += characterBytes
  }
  return output
}
