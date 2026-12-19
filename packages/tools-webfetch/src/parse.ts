import { parse } from 'node-html-parser'
import type { FetchedLink } from './types.js'

const MAX_HTML_LENGTH = 1_000_000

export interface ParseLinksInput {
  readonly html: string
  readonly baseUrl?: string
  readonly dedupe?: boolean
  readonly maxHtmlLength?: number
}

export function parseLinks(input: ParseLinksInput): FetchedLink[] {
  const html = input.html.trim()
  if (!html) {
    return []
  }
  const maxLength = input.maxHtmlLength ?? MAX_HTML_LENGTH
  if (html.length > maxLength) {
    throw new Error(`html exceeds input limit: ${maxLength} characters`)
  }

  const root = parse(html)
  const dedupe = input.dedupe ?? true
  const seen = new Set<string>()
  const links: FetchedLink[] = []

  for (const anchor of root.querySelectorAll('a')) {
    const rawHref = anchor.getAttribute('href')?.trim()
    if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
      continue
    }
    const href = normalizeHref(rawHref, input.baseUrl)
    if (!href || (dedupe && seen.has(href))) {
      continue
    }
    if (dedupe) seen.add(href)
    links.push({
      text: anchor.text.replace(/\s+/g, ' ').trim(),
      href,
    })
  }

  return links
}

function normalizeHref(href: string, baseUrl?: string): string {
  if (baseUrl) {
    try {
      const resolved = new URL(href, baseUrl)
      resolved.hash = ''
      return resolved.toString()
    } catch {
      return removeHash(href)
    }
  }
  return removeHash(href)
}

function removeHash(href: string): string {
  const hashIndex = href.indexOf('#')
  return hashIndex >= 0 ? href.slice(0, hashIndex) : href
}
