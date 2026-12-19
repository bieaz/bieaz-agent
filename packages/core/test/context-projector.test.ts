import { describe, expect, it } from 'vitest'
import { projectContext } from '../src/context/projector.js'
import type { Message, ToolMessage } from '../src/session/types.js'

const HUGE_TEXT = 'old page body '.repeat(160)

function segmentIndex(
  snapshotId: string,
  duplicateKinds = 1,
): {
  readonly segments: readonly {
    readonly kind: string
    readonly recoveryRef: string
    readonly preview: string
  }[]
} {
  const segments = []
  for (let copy = 0; copy < duplicateKinds; copy++) {
    for (const kind of ['navigation', 'table', 'footnote', 'appendix'] as const) {
      segments.push({
        kind,
        recoveryRef: `snapshot:${snapshotId}#segment=${kind}-${copy}`,
        preview: `${kind} preview ${copy}`,
      })
    }
  }
  return { segments }
}

function fetchToolMessage(
  toolCallId: string,
  index: number,
  options: { readonly huge?: boolean; readonly duplicateKinds?: number } = {},
): ToolMessage {
  const payload = {
    finalUrl: `https://example.com/pages/${index}`,
    text: options.huge === true ? `${HUGE_TEXT}-${index}` : `recent body ${index}`,
    segmentIndex: segmentIndex(`snap-${index}`, options.duplicateKinds ?? 1),
    pageQuality: { status: 'ok' },
  }
  const content = JSON.stringify(payload)
  const bytes = Buffer.byteLength(content, 'utf8')
  return {
    role: 'tool',
    toolCallId,
    name: 'fetch_page',
    content,
    rawResultBytes: bytes,
    providerContextBytes: bytes,
    estimatedTokens: Math.ceil(bytes / 4),
    truncated: false,
    terminationReason: 'completed',
    artifactRefs: [`.artifacts/sha256/${toolCallId}`],
    segmentRefs: payload.segmentIndex.segments.map((segment) => segment.recoveryRef),
    contentDigest: `digest-${toolCallId}`,
    contentSummary: `summary for ${toolCallId}`,
  }
}

function callMessage(toolCallId: string, index: number): Message {
  return {
    role: 'assistant',
    content: `Fetched page ${index}.`,
    toolCalls: [
      {
        id: toolCallId,
        name: 'fetch_page',
        arguments: { url: `https://example.com/pages/${index}` },
      },
    ],
  }
}

function buildBudgetScenario(): readonly Message[] {
  const messages: Message[] = [
    { role: 'system', content: 'You are a careful research agent.' },
    { role: 'user', content: 'Find the important facts across these pages.' },
  ]

  for (let index = 1; index <= 5; index++) {
    const callId = `call-${index}`
    messages.push(callMessage(callId, index))
    messages.push(fetchToolMessage(callId, index, { huge: true }))
  }

  messages.push(callMessage('call-recent', 6))
  messages.push(fetchToolMessage('call-recent', 6))
  return messages
}

describe('context projector', () => {
  it('projects deterministically within budget while preserving required message metadata', () => {
    const messages = buildBudgetScenario()
    const original = structuredClone(messages)
    const options = { maxBytes: 1800, maxEstimatedTokens: 450 }

    const projection = projectContext(messages, options)
    const repeated = projectContext(messages, options)

    expect(projection).toEqual(repeated)
    expect(Buffer.byteLength(JSON.stringify(projection.messages), 'utf8')).toBeLessThanOrEqual(1800)
    expect(projection.messages[0]).toEqual(messages[0])
    expect(projection.messages[1]).toEqual(messages[1])
    expect(projection.messages.at(-1)).toEqual(messages.at(-1))
    expect(projection.omittedToolCalls).toBeGreaterThan(0)
    expect(projection.contextComposition.estimatedTokens).toBeGreaterThan(0)
    expect(projection.contextComposition.afterBytes).toBeLessThanOrEqual(1800)
    expect(projection.artifacts).toEqual(
      expect.arrayContaining([
        {
          toolCallId: 'call-recent',
          artifactId: '.artifacts/sha256/call-recent',
        },
      ]),
    )
    expect(projection.segments).toEqual(
      expect.arrayContaining([
        {
          kind: 'navigation',
          ref: 'snapshot:snap-6#segment=navigation-0',
          toolCallId: 'call-recent',
        },
      ]),
    )
    expect(messages).toEqual(original)
  })

  it('enforces estimated token budgets with conservative non-ASCII estimates', () => {
    const oldText = '中'.repeat(400)
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'question' },
      {
        role: 'assistant',
        content: 'calling tool',
        toolCalls: [{ id: 'old-call', name: 'fetch_page', arguments: {} }],
      },
      {
        role: 'tool',
        toolCallId: 'old-call',
        name: 'fetch_page',
        content: JSON.stringify({ text: oldText }),
        contentSummary: 'old page',
      },
      { role: 'assistant', content: 'final' },
    ]

    const projection = projectContext(messages, {
      maxBytes: 10_000,
      maxEstimatedTokens: 400,
    })

    expect(projection.contextComposition.estimatedTokens).toBeLessThanOrEqual(400)
    expect(JSON.stringify(projection.messages)).not.toContain(oldText)
  })

  it('keeps source urls and recoverable references while compressing older tool bodies', () => {
    const messages = buildBudgetScenario()
    const projection = projectContext(messages, { maxBytes: 5000, profile: 'balanced' })

    const serialized = JSON.stringify(projection.messages)
    expect(serialized).toContain('https://example.com/pages/1')
    expect(serialized).toContain('snapshot:snap-1#segment=navigation-0')
    expect(serialized).toContain('.artifacts/sha256/call-1')
    expect(serialized).not.toContain(HUGE_TEXT)
    expect(projection.contextComposition.afterBytes).toBeLessThan(
      projection.contextComposition.beforeBytes,
    )
  })

  it('increases table, footnote, appendix, and navigation recall in high-recall mode', () => {
    const messages: Message[] = [
      { role: 'system', content: 'System.' },
      { role: 'user', content: 'Summarize the evidence.' },
    ]
    for (let index = 1; index <= 3; index++) {
      const callId = `call-${index}`
      messages.push(callMessage(callId, index))
      messages.push(
        fetchToolMessage(callId, index, {
          huge: index < 3,
          duplicateKinds: 3,
        }),
      )
    }

    const balanced = projectContext(messages, { maxBytes: 8000, profile: 'balanced' })
    const highRecall = projectContext(messages, { maxBytes: 8000, profile: 'high-recall' })

    expect(balanced.contextComposition.profile).toBe('balanced')
    expect(highRecall.contextComposition.profile).toBe('high-recall')
    expect(highRecall.segments.length).toBeGreaterThan(balanced.segments.length)
    for (const kind of ['table', 'footnote', 'appendix', 'navigation'] as const) {
      expect(highRecall.segments.filter((segment) => segment.kind === kind).length).toBeGreaterThan(
        balanced.segments.filter((segment) => segment.kind === kind).length,
      )
    }
    expect(Buffer.byteLength(JSON.stringify(highRecall.messages), 'utf8')).toBeLessThanOrEqual(8000)
  })

  it('preserves unfinished tool actions and recent error diagnostics', () => {
    const messages: Message[] = [
      { role: 'system', content: 'System.' },
      {
        role: 'assistant',
        content: 'Need one more page.',
        toolCalls: [
          {
            id: 'unfinished-call',
            name: 'fetch_page',
            arguments: { url: 'https://example.com/missing' },
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'failed-call',
        name: 'websearch',
        content: 'provider failed while reading https://example.com/failure',
        isError: true,
        errorCode: 'execution-error',
        terminationReason: 'error',
        contentSummary: 'provider failed',
      },
      { role: 'user', content: 'Use whatever evidence is already available.' },
    ]

    const projection = projectContext(messages, { maxBytes: 1500 })

    expect(projection.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'assistant',
          toolCalls: expect.arrayContaining([
            expect.objectContaining({ id: 'unfinished-call', name: 'fetch_page' }),
          ]),
        }),
        expect.objectContaining({
          role: 'tool',
          toolCallId: 'failed-call',
          isError: true,
          errorCode: 'execution-error',
        }),
      ]),
    )
    expect(JSON.stringify(projection.messages)).toContain('https://example.com/failure')
    expect(projection.messages.at(-1)).toEqual(messages.at(-1))
  })

  it('rejects invalid projection budgets', () => {
    expect(() => projectContext([], { maxBytes: -1 })).toThrow(/maxBytes/u)
    expect(() => projectContext([], { maxBytes: 10, maxEstimatedTokens: 0 })).toThrow(
      /maxEstimatedTokens/u,
    )
  })
})
