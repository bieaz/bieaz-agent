const REDACTED = '[REDACTED]'
const CIRCULAR = '[Circular]'
const UNSERIALIZABLE = '[Unserializable]'

const SENSITIVE_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'password',
  'secret',
  'client-secret',
  'private-key',
  'api-key',
  'apikey',
  'x-api-key',
  'access-token',
  'refresh-token',
  'id-token',
  'token',
  'credential',
  'credentials',
  'signature',
  'sig',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  'x-goog-signature',
])

const SENSITIVE_KEY_VALUE_PATTERN =
  /\b(x-amz-signature|x-amz-credential|x-amz-security-token|x-goog-signature|x-api-key|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|private[_-]?key|authorization|password|secret|signature|credential|token|sig)\b(\s*[=:]\s*)(["']?)([^"'\s&,;]+)\3/gi

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replaceAll('_', '-')
}

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(normalizeKey(key))
}

function decodeQueryKey(key: string): string {
  try {
    return decodeURIComponent(key.replaceAll('+', ' '))
  } catch {
    return key
  }
}

function redactText(input: string): string {
  let result = input.replace(/\bBearer\s+[^\s,;]+/gi, `Bearer ${REDACTED}`)

  result = result.replace(
    SENSITIVE_KEY_VALUE_PATTERN,
    (_match, key: string, separator: string, quote: string) =>
      `${key}${separator}${quote}${REDACTED}${quote}`,
  )

  result = result.replace(/([?&])([^=&#\s]+)=([^&#\s]*)/g, (match, marker, key) => {
    if (!isSensitiveKey(decodeQueryKey(key))) {
      return match
    }
    return `${marker}${key}=${REDACTED}`
  })

  return result
}

function redactObject(input: object, active: WeakSet<object>): unknown {
  if (active.has(input)) {
    return CIRCULAR
  }

  active.add(input)

  try {
    if (input instanceof Date) {
      return Number.isNaN(input.getTime()) ? UNSERIALIZABLE : input.toISOString()
    }

    if (input instanceof URL) {
      return redactText(input.toString())
    }

    if (Array.isArray(input)) {
      return input.map((value) => redactInternal(value, active))
    }

    const output: Record<string, unknown> = {}

    if (input instanceof Error) {
      output.name = redactText(input.name)
      output.message = redactText(input.message)
      if (input.stack !== undefined) {
        output.stack = redactText(input.stack)
      }
      if (input.cause !== undefined) {
        output.cause = redactInternal(input.cause, active)
      }
    }

    for (const key of Object.keys(input)) {
      if (Object.hasOwn(output, key)) {
        continue
      }

      if (isSensitiveKey(key)) {
        Object.defineProperty(output, key, {
          value: REDACTED,
          enumerable: true,
          configurable: true,
          writable: true,
        })
        continue
      }

      let value: unknown
      try {
        value = (input as Record<string, unknown>)[key]
      } catch {
        value = UNSERIALIZABLE
      }

      Object.defineProperty(output, key, {
        value: redactInternal(value, active),
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }

    return output
  } finally {
    active.delete(input)
  }
}

function redactInternal(value: unknown, active: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return redactText(value)
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (value === undefined) {
    return undefined
  }
  if (typeof value === 'bigint') {
    return value.toString()
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    return UNSERIALIZABLE
  }
  return redactObject(value, active)
}

export function redactValue(value: unknown): unknown {
  return redactInternal(value, new WeakSet())
}
