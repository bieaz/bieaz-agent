import { parse } from 'node-html-parser'

const MAX_HTML_LENGTH = 1_000_000
const MAX_EXTRACTED_LENGTH = 10_000

export interface ExtractContentInput {
  readonly html: string
  readonly selector?: string
}

export function extractContent(input: ExtractContentInput): string {
  const html = input.html.trim()
  if (!html) {
    return ''
  }
  if (html.length > MAX_HTML_LENGTH) {
    throw new Error(`html exceeds input limit: ${MAX_HTML_LENGTH} characters`)
  }

  const root = parse(html)
  if (input.selector) {
    const text = root
      .querySelectorAll(input.selector)
      .map((node) => node.text)
      .join('\n')
    return trimText(text)
  }

  for (const node of root.querySelectorAll('script, style, noscript')) {
    node.remove()
  }
  return trimText(root.text)
}

function trimText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_EXTRACTED_LENGTH)
}
