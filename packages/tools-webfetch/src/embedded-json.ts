import { parse } from 'node-html-parser'

export type EmbeddedJsonKind = 'json-ld' | 'next-data'

export type EmbeddedJsonFailureReason = 'embedded-json-not-found' | 'invalid-embedded-json'

export interface EmbeddedJsonExtractionResult {
  readonly blocks: readonly unknown[]
  readonly reason?: EmbeddedJsonFailureReason
}

export function extractEmbeddedJsonBlocks(
  html: string,
  kind: EmbeddedJsonKind,
): EmbeddedJsonExtractionResult {
  if (html.trim().length === 0) {
    return { blocks: [], reason: 'embedded-json-not-found' }
  }
  const root = parse(html)
  const scripts = root.querySelectorAll('script').filter((script) => matchesScript(script, kind))
  if (scripts.length === 0) {
    return { blocks: [], reason: 'embedded-json-not-found' }
  }

  const blocks: unknown[] = []
  for (const script of scripts) {
    const content = script.text.trim()
    if (content.length === 0) {
      return { blocks: [], reason: 'invalid-embedded-json' }
    }
    try {
      blocks.push(JSON.parse(content))
    } catch {
      return { blocks: [], reason: 'invalid-embedded-json' }
    }
  }
  return { blocks }
}

function matchesScript(
  script: { getAttribute(name: string): string | undefined },
  kind: EmbeddedJsonKind,
): boolean {
  const id = script.getAttribute('id')?.trim().toLowerCase()
  const type = script.getAttribute('type')?.split(';')[0]?.trim().toLowerCase()
  if (kind === 'json-ld') {
    return type === 'application/ld+json'
  }
  return id === '__next_data__' || type === 'application/json'
}
