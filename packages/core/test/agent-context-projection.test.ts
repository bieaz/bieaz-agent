import { describe, expect, it } from 'vitest'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import {
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
} from '../src/index.js'
import type { AgentEventMap, LlmRequest, Provider, ToolDefinition } from '../src/index.js'

const LARGE_BODY_MARKER = 'large-provider-body-marker-'.repeat(35)

describe('agent context projection', () => {
  it('uses conservative token estimates for non-ASCII tool results in request composition', async () => {
    let step = 0
    const provider: Provider = {
      async request() {
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'cjk-1', name: 'websearch', arguments: { query: '中文' } }],
          }
        }
        return { type: 'final', content: 'done' }
      },
    }
    const searchTool: ToolDefinition = {
      name: 'websearch',
      description: 'Return non-ASCII evidence.',
      parameters: { type: 'object' },
      execute() {
        return { content: JSON.stringify({ text: '中文'.repeat(200) }) }
      },
    }
    const registry = createToolRegistry()
    registry.register(searchTool)
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(createSession('cjk-composition'), 'query', {
      runId: 'cjk-composition-run',
    })
    const attempts =
      result.events?.filter((event) => event.type === 'provider.attempt.started') ?? []
    const composition = attempts[1]?.payload as
      | { contextComposition?: { toolResults?: { bytes: number; estimatedTokens: number } } }
      | undefined
    const toolResults = composition?.contextComposition?.toolResults

    expect(toolResults).toBeDefined()
    expect(toolResults!.estimatedTokens).toBeGreaterThan(Math.ceil(toolResults!.bytes / 4))
  })

  it('sends a budgeted deterministic projection while preserving the full session', async () => {
    const requests: LlmRequest[] = []
    let step = 0
    const provider: Provider = {
      async request(request) {
        requests.push({ ...request, messages: structuredClone(request.messages) })
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              {
                id: 'search-1',
                name: 'websearch',
                arguments: { query: 'q'.repeat(1_000) },
              },
            ],
          }
        }
        return { type: 'final', content: 'projected answer' }
      },
    }

    const searchTool: ToolDefinition = {
      name: 'websearch',
      description: 'Return a large but valid result payload.',
      readOnly: true,
      parameters: { type: 'object' },
      execute() {
        const content = JSON.stringify({
          results: [
            {
              title: 'Source one',
              url: 'https://example.com/source',
              snippet: LARGE_BODY_MARKER,
            },
          ],
          padding: LARGE_BODY_MARKER,
        })
        const bytes = Buffer.byteLength(content, 'utf8')
        return {
          content,
          rawResultBytes: bytes,
          providerContextBytes: bytes,
          estimatedTokens: Math.ceil(bytes / 4),
          truncated: false,
          terminationReason: 'completed',
          artifactRefs: ['.artifacts/sha256/source-one'],
          segmentRefs: ['snapshot:snap-1#segment=navigation-0'],
          contentSummary: 'Source one summary',
          sources: [
            {
              sourceId: 'source:one',
              title: 'Source one',
              url: 'https://example.com/source',
            },
          ],
        }
      },
    }

    const registry = createToolRegistry()
    registry.register(searchTool)
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession('projected-session')
    const result = await loop.run(session, 'summarize the evidence', {
      runId: 'projected-run',
      budgetProfile: 'high-recall',
      budgetOverride: { maxContextBytes: 3_000, maxContextTokens: 20_000 },
    })

    expect(result.status).toBe('completed')
    expect(requests).toHaveLength(2)
    expect(Buffer.byteLength(JSON.stringify(requests[1]?.messages), 'utf8')).toBeLessThanOrEqual(
      3_000,
    )
    expect(JSON.stringify(requests[1]?.messages)).not.toContain(LARGE_BODY_MARKER)
    expect(JSON.stringify(requests[1]?.messages)).toContain('https://example.com/source')
    expect(requests[1]?.messages[0]).toEqual(requests[0]?.messages[0])
    expect(requests[1]?.messages.some((message) => message.role === 'user')).toBe(true)
    expect(JSON.stringify(session.messages())).toContain(LARGE_BODY_MARKER)

    const attemptEvents =
      result.events?.filter((event) => event.type === 'provider.attempt.started') ?? []
    expect(attemptEvents).toHaveLength(2)
    expect(attemptEvents[1]?.payload).toMatchObject({
      contextProjection: {
        profile: 'high-recall',
        beforeBytes: expect.any(Number),
        afterBytes: expect.any(Number),
        omittedMessages: expect.any(Number),
        omittedToolCalls: expect.any(Number),
        omittedSegments: expect.any(Number),
        artifacts: expect.arrayContaining([
          {
            toolCallId: 'search-1',
            artifactId: '.artifacts/sha256/source-one',
          },
        ]),
        segments: expect.arrayContaining([
          {
            kind: 'navigation',
            ref: 'snapshot:snap-1#segment=navigation-0',
            toolCallId: 'search-1',
          },
        ]),
      },
      contextComposition: {
        raw: { bytes: expect.any(Number) },
        projected: { bytes: expect.any(Number) },
      },
    })
    const secondAttempt = attemptEvents[1]?.payload as {
      contextComposition?: { raw?: { bytes?: number }; projected?: { bytes?: number } }
      contextProjection?: { beforeBytes?: number; afterBytes?: number }
    }
    expect(secondAttempt.contextProjection?.afterBytes).toBeLessThan(
      secondAttempt.contextProjection?.beforeBytes ?? 0,
    )
    expect(secondAttempt.contextComposition?.projected?.bytes).toBeLessThanOrEqual(
      secondAttempt.contextComposition?.raw?.bytes ?? 0,
    )
  })
})
