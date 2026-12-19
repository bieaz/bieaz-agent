import { parse, type HTMLElement } from 'node-html-parser'

const MAX_HTML_LENGTH = 1_000_000
const MAX_AVAILABLE_ITEMS = 20

export interface ExtractContentInput {
  readonly html: string
  readonly selector?: string
  readonly heading?: string
  readonly anchor?: string
  readonly maxHtmlLength?: number
}

export type ExtractContentFailureReason =
  | 'selector-no-match'
  | 'heading-no-match'
  | 'anchor-no-match'
  | 'empty-extraction'
  | 'invalid-selector'

export interface ExtractContentResult {
  readonly text: string
  readonly matched: boolean
  readonly reason?: ExtractContentFailureReason
  readonly selector?: string
  readonly heading?: string
  readonly anchor?: string
  readonly availableHeadings?: readonly string[]
  readonly availableAnchors?: readonly string[]
}

export function extractContentResult(input: ExtractContentInput): ExtractContentResult {
  const html = input.html.trim()
  if (!html) {
    return {
      text: '',
      matched: false,
      reason: 'empty-extraction',
      ...(input.selector === undefined ? {} : { selector: input.selector }),
      ...(input.heading === undefined ? {} : { heading: input.heading }),
      ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
    }
  }
  const maxLength = input.maxHtmlLength ?? MAX_HTML_LENGTH
  if (html.length > maxLength) {
    throw new Error(`html exceeds input limit: ${maxLength} characters`)
  }

  const root = parse(html)
  for (const node of root.querySelectorAll('script, style, noscript')) {
    node.remove()
  }

  const availableHeadings = collectAvailableHeadings(root)
  const availableAnchors = collectAvailableAnchors(root)
  const context = {
    ...(input.selector === undefined ? {} : { selector: input.selector }),
    ...(input.heading === undefined ? {} : { heading: input.heading }),
    ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
  }

  if (input.selector !== undefined) {
    let nodes: HTMLElement[]
    try {
      nodes = root.querySelectorAll(input.selector)
    } catch {
      return {
        text: '',
        matched: false,
        reason: 'invalid-selector',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    if (nodes.length === 0) {
      return {
        text: '',
        matched: false,
        reason: 'selector-no-match',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    const text = trimText(nodes.map((node) => node.text).join(' '))
    if (text.length === 0) {
      return {
        text: '',
        matched: false,
        reason: 'empty-extraction',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    return { text, matched: true, ...context, availableHeadings, availableAnchors }
  }

  if (input.heading !== undefined) {
    const headingNode = findHeading(root, input.heading)
    if (headingNode === undefined) {
      return {
        text: '',
        matched: false,
        reason: 'heading-no-match',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    const text = extractHeadingSection(headingNode)
    if (text.length === 0) {
      return {
        text: '',
        matched: false,
        reason: 'empty-extraction',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    return { text, matched: true, ...context, availableHeadings, availableAnchors }
  }

  if (input.anchor !== undefined) {
    const anchor = input.anchor.trim().replace(/^#/u, '')
    const node = findByAnchor(root, anchor)
    if (node === undefined) {
      return {
        text: '',
        matched: false,
        reason: 'anchor-no-match',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    const text = trimText(node.text)
    if (text.length === 0) {
      return {
        text: '',
        matched: false,
        reason: 'empty-extraction',
        ...context,
        availableHeadings,
        availableAnchors,
      }
    }
    return { text, matched: true, ...context, availableHeadings, availableAnchors }
  }

  const text = trimText(root.text)
  if (text.length === 0) {
    return {
      text: '',
      matched: false,
      reason: 'empty-extraction',
      availableHeadings,
      availableAnchors,
    }
  }
  return { text, matched: true, availableHeadings, availableAnchors }
}

export function extractContent(input: ExtractContentInput): string {
  return extractContentResult(input).text
}

function collectAvailableHeadings(root: HTMLElement): readonly string[] {
  const headings: string[] = []
  for (const node of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const text = trimText(node.text)
    if (text.length > 0 && !headings.includes(text)) {
      headings.push(text)
      if (headings.length >= MAX_AVAILABLE_ITEMS) {
        break
      }
    }
  }
  return headings
}

function collectAvailableAnchors(root: HTMLElement): readonly string[] {
  const anchors: string[] = []
  for (const node of root.querySelectorAll('[id]')) {
    const id = node.getAttribute('id')?.trim()
    if (id && !anchors.includes(id)) {
      anchors.push(id)
      if (anchors.length >= MAX_AVAILABLE_ITEMS) {
        break
      }
    }
  }
  return anchors
}

function findHeading(root: HTMLElement, target: string): HTMLElement | undefined {
  const normalizedTarget = normalizeForMatch(target)
  if (normalizedTarget.length === 0) {
    return undefined
  }
  const headings = root.querySelectorAll('h1, h2, h3, h4, h5, h6')
  let partial: HTMLElement | undefined
  for (const heading of headings) {
    const text = normalizeForMatch(heading.text)
    if (text === normalizedTarget) {
      return heading
    }
    if (
      partial === undefined &&
      text.length > 0 &&
      (text.includes(normalizedTarget) || normalizedTarget.includes(text))
    ) {
      partial = heading
    }
  }
  return partial
}

function extractHeadingSection(heading: HTMLElement): string {
  const parent = heading.parentNode
  if (parent !== null) {
    const tag = parent.tagName.toLowerCase()
    const headingsInParent = parent.querySelectorAll('h1, h2, h3, h4, h5, h6')
    if ((tag === 'section' || tag === 'article') && headingsInParent.length <= 1) {
      const text = trimText(parent.text)
      if (text.length > 0) {
        return text
      }
    }
  }

  const level = headingLevel(heading.tagName)
  const parts: string[] = [trimText(heading.text)]
  let sibling = heading.nextElementSibling
  while (sibling !== null) {
    if (headingLevel(sibling.tagName) <= level) {
      break
    }
    const text = trimText(sibling.text)
    if (text.length > 0) {
      parts.push(text)
    }
    sibling = sibling.nextElementSibling
  }
  return trimText(parts.join(' '))
}

function findByAnchor(root: HTMLElement, anchor: string): HTMLElement | undefined {
  if (anchor.length === 0) {
    return undefined
  }
  const normalizedAnchor = anchor.toLowerCase()
  for (const node of root.querySelectorAll('[id]')) {
    if ((node.getAttribute('id') ?? '').trim() === anchor) {
      return node
    }
  }
  for (const node of root.querySelectorAll('[id]')) {
    if ((node.getAttribute('id') ?? '').trim().toLowerCase() === normalizedAnchor) {
      return node
    }
  }
  const directHeading = findHeading(root, anchor)
  if (directHeading !== undefined) {
    return directHeading
  }
  if (normalizedAnchor.startsWith('section-')) {
    return findHeading(root, anchor.slice('section-'.length))
  }
  return undefined
}

function headingLevel(tagName: string): number {
  const match = /^h([1-6])$/iu.exec(tagName)
  return match?.[1] === undefined ? 99 : Number(match[1])
}

function normalizeForMatch(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().toLowerCase()
}

function trimText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}
