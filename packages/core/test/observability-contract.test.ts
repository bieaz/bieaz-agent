import { describe, expect, it } from 'vitest'
import {
  TRACE_SCHEMA_VERSION,
  classifyUsage,
  createContextComposition,
  createRecallObservation,
  createTimingBreakdown,
  createTraceHeader,
  createTraceLink,
  redactValue,
} from '../src/index.js'

describe('observability contracts', () => {
  it('distinguishes omitted usage from explicitly reported zero usage', () => {
    expect(classifyUsage(undefined)).toEqual({
      status: 'not-reported',
      reason: 'provider-omitted',
    })
    expect(classifyUsage({ inputTokens: 0, outputTokens: 0 })).toEqual({
      status: 'reported',
      usage: { inputTokens: 0, outputTokens: 0 },
    })
  })

  it('redacts nested credentials, signed URL parameters, and error text', () => {
    const circular: Record<string, unknown> = {
      authorization: 'Bearer secret-token',
      url: 'https://example.com/file?X-Amz-Signature=abc&name=ok',
      nested: ['api_key=sk-live-123'],
      error: new Error('request failed with Bearer secret-token'),
    }
    circular.self = circular

    const redacted = redactValue(circular) as Record<string, unknown>

    expect(redacted).toMatchObject({
      authorization: '[REDACTED]',
      url: 'https://example.com/file?X-Amz-Signature=[REDACTED]&name=ok',
      nested: ['api_key=[REDACTED]'],
      error: { message: 'request failed with Bearer [REDACTED]' },
    })
    expect(() => JSON.stringify(redacted)).not.toThrow()
    expect(JSON.stringify(redacted)).not.toContain('secret-token')
    expect(JSON.stringify(redacted)).not.toContain('sk-live-123')
  })

  it('preserves recovery metadata while redacting signed evidence URLs', () => {
    const redacted = redactValue({
      content: {
        snapshotId: 'snap-1',
        finalUrl: 'https://example.com/download?X-Amz-Signature=secret',
        truncated: true,
      },
      diagnostics: {
        recall: { stage: 'fetch', discoveredCount: 1, retainedCount: 1 },
      },
    })

    expect(redacted).toMatchObject({
      content: {
        snapshotId: 'snap-1',
        finalUrl: 'https://example.com/download?X-Amz-Signature=[REDACTED]',
        truncated: true,
      },
    })
    expect(JSON.stringify(redacted)).not.toContain('secret')
  })

  it('redacts sensitive query parameter names case-insensitively', () => {
    expect(
      redactValue('https://example.com/download?X-Goog-Signature=abc&x-api-key=key&page=1'),
    ).toBe('https://example.com/download?X-Goog-Signature=[REDACTED]&x-api-key=[REDACTED]&page=1')
  })

  it('defines versioned, rebuildable trace metadata and stable relations', () => {
    expect(TRACE_SCHEMA_VERSION).toBe(1)
    expect(createTraceHeader({ runId: 'run-1', sessionId: 'session-1' })).toMatchObject({
      schemaVersion: 1,
      source: 'session-events-result',
    })

    const first = createTraceLink({
      taskId: 'task-1',
      runId: 'run-1',
      sessionId: 'session-1',
      step: 2,
      attemptId: 'attempt-1',
      callId: 'call-1',
      sourceId: 'source-1',
    })
    const retry = createTraceLink({
      taskId: 'task-1',
      runId: 'run-1',
      sessionId: 'session-1',
      step: 2,
      attemptId: 'attempt-2',
    })

    expect(first.attemptId).not.toBe(retry.attemptId)
    expect(first).toEqual({
      taskId: 'task-1',
      runId: 'run-1',
      sessionId: 'session-1',
      step: 2,
      attemptId: 'attempt-1',
      callId: 'call-1',
      sourceId: 'source-1',
    })
  })

  it('records recall without claiming answer correctness', () => {
    expect(
      createRecallObservation({
        stage: 'extract',
        discoveredCount: 10,
        retainedCount: 4,
        droppedReasons: { 'outside-main-text': 6 },
      }),
    ).toEqual({
      stage: 'extract',
      discoveredCount: 10,
      retainedCount: 4,
      droppedReasons: { 'outside-main-text': 6 },
      recall: 0.4,
    })
    expect(
      createRecallObservation({ stage: 'search', discoveredCount: 0, retainedCount: 0 }).recall,
    ).toBe(0)
  })

  it('reconciles context component sizes with the projected request', () => {
    expect(
      createContextComposition({
        systemPrompt: { bytes: 10, estimatedTokens: 3 },
        messages: { bytes: 20, estimatedTokens: 5 },
        toolSchema: { bytes: 30, estimatedTokens: 8 },
        toolResults: { bytes: 40, estimatedTokens: 10 },
        projected: { bytes: 70, estimatedTokens: 18 },
      }),
    ).toEqual({
      systemPrompt: { bytes: 10, estimatedTokens: 3 },
      messages: { bytes: 20, estimatedTokens: 5 },
      toolSchema: { bytes: 30, estimatedTokens: 8 },
      toolResults: { bytes: 40, estimatedTokens: 10 },
      raw: { bytes: 100, estimatedTokens: 26 },
      projected: { bytes: 70, estimatedTokens: 18 },
    })
    expect(() =>
      createContextComposition({
        systemPrompt: { bytes: 10, estimatedTokens: 3 },
        messages: { bytes: 20, estimatedTokens: 5 },
        toolSchema: { bytes: 30, estimatedTokens: 8 },
        toolResults: { bytes: 40, estimatedTokens: 10 },
        projected: { bytes: 101, estimatedTokens: 18 },
      }),
    ).toThrow('projected context size cannot exceed raw context size')
  })

  it('reconciles stage durations into a stable breakdown', () => {
    expect(
      createTimingBreakdown([
        { stage: 'queue', durationMs: 2 },
        { stage: 'provider-request', durationMs: 10 },
        { stage: 'streaming', durationMs: 5 },
        { stage: 'tool', durationMs: 3 },
        { stage: 'parsing', durationMs: 1 },
        { stage: 'artifact-io', durationMs: 1 },
        { stage: 'retry-wait', durationMs: 4 },
      ]),
    ).toEqual({
      stages: [
        { stage: 'queue', durationMs: 2 },
        { stage: 'provider-request', durationMs: 10 },
        { stage: 'streaming', durationMs: 5 },
        { stage: 'tool', durationMs: 3 },
        { stage: 'parsing', durationMs: 1 },
        { stage: 'artifact-io', durationMs: 1 },
        { stage: 'retry-wait', durationMs: 4 },
      ],
      totalMs: 26,
    })
  })
})
