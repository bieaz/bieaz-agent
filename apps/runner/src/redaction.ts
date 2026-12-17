const ATTACHMENT_LINK_PATTERN = /!?\[((?:附件|attachment)\s*\d+)\]\([^\s)]+(?:\s+"[^"]*")?\)/gi
const URL_QUERY_PATTERN = /(https?:\/\/[^\s<>"')]+?)\?[^\s<>"')]*/g

export function sanitizeText(text: string, secret: string): string {
  let result = secret.length > 0 ? text.split(secret).join('[REDACTED]') : text
  result = result.replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
  result = result.replace(ATTACHMENT_LINK_PATTERN, '[$1]')
  result = result.replace(URL_QUERY_PATTERN, '$1?[REDACTED]')
  return result
}

export function sanitizeValue(value: unknown, secret: string): unknown {
  if (typeof value === 'string') {
    return sanitizeText(value, secret)
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, secret))
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, sanitizeValue(child, secret)]),
    )
  }
  return value
}

export function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return ''
  }
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return text
  }
  const marker = '...[truncated]'
  const markerBytes = Buffer.byteLength(marker, 'utf8')
  const budget = markerBytes < maxBytes ? maxBytes - markerBytes : maxBytes
  let result = ''
  let used = 0
  for (const char of text) {
    const bytes = Buffer.byteLength(char, 'utf8')
    if (used + bytes > budget) {
      break
    }
    result += char
    used += bytes
  }
  return markerBytes < maxBytes ? `${result}${marker}` : result
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  )
}
