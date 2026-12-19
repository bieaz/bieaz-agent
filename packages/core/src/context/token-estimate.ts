export interface TokenBudgetOptions {
  readonly maxBytes?: number
  readonly maxEstimatedTokens?: number
}

export interface FittedText {
  readonly text: string
  readonly bytes: number
  readonly estimatedTokens: number
  readonly truncated: boolean
}

export function estimateTextTokens(value: string): number {
  let asciiBytes = 0
  let nonAsciiCharacters = 0
  for (const character of value) {
    const codePoint = character.codePointAt(0)
    if (codePoint !== undefined && codePoint <= 0x7f) {
      asciiBytes += 1
    } else {
      nonAsciiCharacters += 1
    }
  }
  return Math.ceil((asciiBytes + nonAsciiCharacters * 4) / 4)
}

export function estimateSerializedTokens(value: unknown): number {
  const serialized = JSON.stringify(value)
  return serialized === undefined ? 0 : estimateTextTokens(serialized)
}

export function fitTextToTokenBudget(value: string, options: TokenBudgetOptions = {}): FittedText {
  const maxBytes = normalizeLimit(options.maxBytes)
  const maxEstimatedTokens = normalizeLimit(options.maxEstimatedTokens)

  if (
    (maxBytes !== undefined && maxBytes === 0) ||
    (maxEstimatedTokens !== undefined && maxEstimatedTokens === 0)
  ) {
    return {
      text: '',
      bytes: 0,
      estimatedTokens: 0,
      truncated: value.length > 0,
    }
  }

  let bytes = 0
  let asciiBytes = 0
  let nonAsciiCharacters = 0
  let text = ''

  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, 'utf8')
    const codePoint = character.codePointAt(0)
    const isAscii = codePoint !== undefined && codePoint <= 0x7f
    const nextBytes = bytes + characterBytes
    const nextAsciiBytes = asciiBytes + (isAscii ? 1 : 0)
    const nextNonAsciiCharacters = nonAsciiCharacters + (isAscii ? 0 : 1)
    const nextEstimatedTokens = Math.ceil((nextAsciiBytes + nextNonAsciiCharacters * 4) / 4)

    if (
      (maxBytes !== undefined && nextBytes > maxBytes) ||
      (maxEstimatedTokens !== undefined && nextEstimatedTokens > maxEstimatedTokens)
    ) {
      break
    }

    bytes = nextBytes
    asciiBytes = nextAsciiBytes
    nonAsciiCharacters = nextNonAsciiCharacters
    text += character
  }

  return {
    text,
    bytes,
    estimatedTokens: Math.ceil((asciiBytes + nonAsciiCharacters * 4) / 4),
    truncated: text.length < value.length,
  }
}

function normalizeLimit(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined
  }
  return Math.max(0, Math.floor(value))
}
