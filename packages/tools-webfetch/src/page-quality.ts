import { parse, NodeType, type HTMLElement, type Node } from 'node-html-parser'
import type { WebFetchContentKind } from './types.js'

export type PageQualityStatus =
  'ok' | 'empty' | 'captcha' | 'anti-bot' | 'login-required' | 'http-error'

export interface PageQuality {
  readonly status: PageQualityStatus
  readonly reason?: string
}

export interface ClassifyPageQualityInput {
  readonly html: string
  readonly status: number
}

const SKIPPED_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template'])
const CAPTCHA_ATTRIBUTE_PATTERN = /(?:captcha|recaptcha|hcaptcha|turnstile)/i
const CAPTCHA_FORM_PATTERN = /(?:captcha|recaptcha|hcaptcha|turnstile|challenge)/i
const LOGIN_TEXT_PATTERN = /(?:sign\s*in|log\s*in|login|authentication|account access)/i
const ANTI_BOT_PATTERNS = [
  /(?:access denied|forbidden)/i,
  /(?:verify(?:\s+that)?\s+you\s+are\s+(?:a\s+)?human|not\s+a\s+robot|human verification)/i,
  /(?:checking your browser|enable javascript(?: and cookies)?)/i,
  /(?:unusual traffic|automated requests|too many requests)/i,
] as const

const SHORT_PAGE_TEXT_LIMIT = 1_500
const SHORT_LOGIN_TEXT_LIMIT = 1_200

export function classifyStructuredContentQuality(input: {
  readonly status: number
  readonly text: string
  readonly kind: WebFetchContentKind
}): PageQuality {
  if (!Number.isFinite(input.status) || input.status < 200 || input.status >= 300) {
    return {
      status: 'http-error',
      reason: `HTTP status ${String(input.status)}`,
    }
  }
  if (input.text.trim().length === 0) {
    return {
      status: 'empty',
      reason: `Empty ${input.kind} content`,
    }
  }
  return {
    status: 'ok',
    reason: `Structured ${input.kind} content`,
  }
}

export function classifyPageQuality(input: ClassifyPageQualityInput): PageQuality {
  if (!Number.isFinite(input.status) || input.status < 200 || input.status >= 300) {
    return {
      status: 'http-error',
      reason: `HTTP status ${String(input.status)}`,
    }
  }
  if (input.html.trim().length === 0) {
    return { status: 'empty', reason: 'No visible page text' }
  }

  const root = parse(input.html)
  const body = root.querySelector('body') ?? root
  const visibleText = normalizeWhitespace(visibleTextOf(body))
  if (visibleText.length === 0) {
    return { status: 'empty', reason: 'No visible page text' }
  }

  const title = normalizeWhitespace(root.querySelector('title')?.text ?? '')
  const headings = root
    .querySelectorAll('h1, h2, h3, h4, h5, h6')
    .map((heading) => normalizeWhitespace(visibleTextOf(heading)))
    .filter((text) => text.length > 0)
    .join(' ')
  const titleAndHeadings = normalizeWhitespace(`${title} ${headings}`)
  const shortPage = visibleText.length <= SHORT_PAGE_TEXT_LIMIT

  if (hasCaptchaChallenge(root, titleAndHeadings, visibleText, shortPage)) {
    return {
      status: 'captcha',
      reason: 'CAPTCHA challenge form or widget detected',
    }
  }

  if (hasAntiBotSignals(titleAndHeadings, visibleText, shortPage)) {
    return {
      status: 'anti-bot',
      reason: 'Anti-bot verification signals detected',
    }
  }

  if (
    visibleText.length <= SHORT_LOGIN_TEXT_LIMIT &&
    hasPasswordInput(root) &&
    LOGIN_TEXT_PATTERN.test(`${titleAndHeadings} ${visibleText}`)
  ) {
    return {
      status: 'login-required',
      reason: 'Short login form with password input detected',
    }
  }

  return { status: 'ok' }
}

function hasCaptchaChallenge(
  root: HTMLElement,
  titleAndHeadings: string,
  visibleText: string,
  shortPage: boolean,
): boolean {
  const forms = root.querySelectorAll('form')
  for (const form of forms) {
    const controls = form.querySelectorAll('input, button, textarea, select')
    const structuralSignal = [
      form.getAttribute('action') ?? '',
      form.getAttribute('class') ?? '',
      form.getAttribute('id') ?? '',
      normalizeWhitespace(visibleTextOf(form)),
      ...controls.flatMap((control) => [
        control.getAttribute('name') ?? '',
        control.getAttribute('id') ?? '',
        control.getAttribute('placeholder') ?? '',
        control.getAttribute('type') ?? '',
        control.getAttribute('class') ?? '',
      ]),
    ].join(' ')

    if (!CAPTCHA_FORM_PATTERN.test(structuralSignal)) {
      continue
    }
    const hasControlSignal = controls.some((control) =>
      CAPTCHA_ATTRIBUTE_PATTERN.test(
        [
          control.getAttribute('name') ?? '',
          control.getAttribute('id') ?? '',
          control.getAttribute('placeholder') ?? '',
          control.getAttribute('class') ?? '',
        ].join(' '),
      ),
    )
    const hasSubmit = controls.some((control) => {
      const tag = control.rawTagName?.toLowerCase() ?? ''
      return tag === 'button' || control.getAttribute('type')?.toLowerCase() === 'submit'
    })
    if (hasControlSignal || (shortPage && hasSubmit)) {
      return true
    }
  }

  if (!shortPage) {
    return false
  }
  const widgets = root.querySelectorAll('iframe, div, section')
  return (
    widgets.some((element) =>
      CAPTCHA_ATTRIBUTE_PATTERN.test(
        [
          element.getAttribute('class') ?? '',
          element.getAttribute('id') ?? '',
          element.getAttribute('src') ?? '',
          element.getAttribute('data-sitekey') ?? '',
        ].join(' '),
      ),
    ) && /(?:captcha|verify|challenge)/i.test(`${titleAndHeadings} ${visibleText}`)
  )
}

function hasAntiBotSignals(
  titleAndHeadings: string,
  visibleText: string,
  shortPage: boolean,
): boolean {
  if (!shortPage) {
    return false
  }
  const combined = `${titleAndHeadings} ${visibleText}`
  const distinctSignals = ANTI_BOT_PATTERNS.filter((pattern) => pattern.test(combined)).length
  return distinctSignals >= 2
}

function hasPasswordInput(root: HTMLElement): boolean {
  return root
    .querySelectorAll('input')
    .some((input) => input.getAttribute('type')?.toLowerCase() === 'password')
}

function visibleTextOf(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return node.text
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return ''
  }
  const element = node as HTMLElement
  const tagName = element.rawTagName?.toLowerCase()
  if (tagName !== undefined && SKIPPED_TEXT_TAGS.has(tagName)) {
    return ''
  }
  return node.childNodes.map(visibleTextOf).join(' ')
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}
