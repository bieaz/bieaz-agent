import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createAgentLoop,
  createDuplicateToolResult,
  createSession,
  createToolRegistry,
  createToolResult,
  createToolResultDeduplicator,
  createToolRuntime,
  ProviderRequestError,
} from '@crawler-agent/core/index.js'
import type {
  AgentEventMap,
  AgentRunResult,
  Provider,
  ToolDefinition,
} from '@crawler-agent/core/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import { createJsonlRunStore } from '../src/index.js'
import { createLegacyRunTrace, serializeRunTrace } from '../src/trace.js'

const runId = '00000000-0000-4000-8000-000000000001'
const sessionId = '00000000-0000-4000-8000-000000000002'
const taskId = 'task-trace-correlation'
const temporaryDirectories: string[] = []

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the input.',
  parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
  execute(input) {
    return { content: `echo:${String(input.value)}` }
  },
}

function scriptedProvider(): Provider {
  let step = 0
  return {
    async request() {
      step++
      if (step === 1) {
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'persisted' } }],
        }
      }
      return { type: 'final', content: 'persisted answer' }
    },
  }
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-run-store-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('jsonl run store', () => {
  it('writes session, events, and result files and loads an equivalent run', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const registry = createToolRegistry()
    registry.register(echoTool)
    const loop = createAgentLoop({
      provider: scriptedProvider(),
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(sessionId)
    const writer = await store.beginRun({ runId, sessionId, session })

    const result = await loop.run(session, 'persist this run', { runId })
    await writer.commit(result)

    const runDirectory = join(rootDir, runId)
    expect((await readdir(runDirectory)).sort()).toEqual([
      'events.jsonl',
      'result.json',
      'session.jsonl',
      'trace.json',
    ])
    await Promise.all([
      access(join(runDirectory, 'session.jsonl')),
      access(join(runDirectory, 'events.jsonl')),
      access(join(runDirectory, 'result.json')),
      access(join(runDirectory, 'trace.json')),
    ])

    const loaded = await store.loadRun(runId)
    expect(loaded.runId).toBe(runId)
    expect(loaded.sessionId).toBe(sessionId)
    expect(loaded.session.messages()).toEqual(session.messages())
    expect(loaded.session.records()).toEqual(session.records())
    expect(loaded.events).toEqual(result.events)
    expect(loaded.result).toEqual(result)
    expect(loaded.result.status).toBe('completed')
    expect(loaded.result.answer).toBe('persisted answer')
    expect(loaded.result.toolCalls).toEqual(result.toolCalls)
    expect(loaded.trace.runId).toBe(runId)
    expect(loaded.trace.sessionId).toBe(sessionId)
    expect(loaded.trace.events.map((event) => event.seq)).toEqual(
      result.events?.map((event) => event.seq),
    )
    expect(loaded.trace.usage.status).toBe('not-reported')
    expect(loaded.trace.schemaVersion).toBe(1)
    expect(loaded.trace.authoritativeSources).toEqual([
      'session.jsonl',
      'events.jsonl',
      'result.json',
    ])
    expect(loaded.trace.size.traceBytes).toBeGreaterThan(0)
    expect(loaded.trace.size.artifactBytes).toBeGreaterThanOrEqual(0)
    await expect(store.loadTrace(runId)).resolves.toEqual(loaded.trace)

    const previousSequence = loaded.session.records().at(-1)?.seq ?? 0
    loaded.session.appendMessage({ role: 'user', content: 'continue from restored session' })
    expect(loaded.session.records().at(-1)).toEqual(
      expect.objectContaining({
        seq: previousSequence + 1,
        message: { role: 'user', content: 'continue from restored session' },
      }),
    )
  })

  it('persists a reconstructable trace with stable run, step, attempt, tool, and source links', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const traceDigest = `sha256:${'a'.repeat(64)}`
    const tools: readonly ToolDefinition[] = [
      {
        name: 'websearch',
        description: 'Search.',
        parameters: { type: 'object' },
        execute() {
          return {
            content: JSON.stringify({
              provider: 'multi',
              query: 'alpha',
              results: [
                {
                  sourceId: 'source:alpha',
                  title: 'Alpha source',
                  url: 'https://source.example/alpha',
                  publishedAt: '2026-12-13T00:00:00.000Z',
                },
              ],
            }),
            diagnostics: {
              backends: [
                {
                  backendAttemptId: 'backend-alpha',
                  name: 'alpha',
                  status: 'succeeded',
                  durationMs: 12,
                  resultCount: 1,
                  sourceIds: ['source:alpha'],
                },
              ],
              recall: {
                stage: 'search',
                discoveredCount: 2,
                retainedCount: 1,
                droppedReasons: { duplicate: 1 },
                recall: 0.5,
              },
            },
          }
        },
      },
      {
        name: 'fetch_page',
        description: 'Fetch.',
        parameters: { type: 'object' },
        execute() {
          return {
            content: JSON.stringify({
              finalUrl: 'https://source.example/alpha',
              title: 'Alpha page',
              body: '<html>alpha</html>',
              contentDigest: traceDigest,
              redirects: ['https://short.example/alpha'],
              artifactRef: 'sha256:alpha',
            }),
            artifactRefs: ['sha256:alpha'],
            diagnostics: {
              status: 'succeeded',
              redirectCount: 1,
              rawBytes: 128,
              parseInputBytes: 128,
              parsedBytes: 12,
              timings: {
                stages: [
                  { stage: 'dns', durationMs: 2 },
                  { stage: 'connect', durationMs: 0 },
                  { stage: 'ttfb', durationMs: 8 },
                  { stage: 'download', durationMs: 3 },
                  { stage: 'parse', durationMs: 1 },
                ],
                totalMs: 14,
              },
            },
          }
        },
      },
    ]
    const registry = createToolRegistry()
    for (const tool of tools) {
      registry.register(tool)
    }
    let providerStep = 0
    const provider: Provider = {
      async request() {
        providerStep++
        if (providerStep === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [
              { id: 'search-call', name: 'websearch', arguments: { query: 'alpha' } },
              {
                id: 'fetch-call',
                name: 'fetch_page',
                arguments: { url: 'https://source.example/alpha' },
              },
            ],
          }
        }
        return { type: 'final', content: 'trace answer' }
      },
    }
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(sessionId)
    const writer = await store.beginRun({ taskId, runId, sessionId, session })
    const result = await loop.run(session, 'trace this run', { taskId, runId })
    await writer.commit(result)

    const loaded = await store.loadRun(runId)
    const trace = loaded.trace
    expect(trace.taskId).toBe(taskId)
    expect(trace.status).toBe('completed')
    expect(trace.providerAttempts).toHaveLength(2)
    expect(trace.providerAttempts.map((attempt) => attempt.step)).toEqual([1, 2])
    expect(
      trace.providerAttempts.every((attempt) => attempt.contextComposition !== undefined),
    ).toBe(true)
    expect(trace.providerAttempts.every((attempt) => attempt.timingBreakdown !== undefined)).toBe(
      true,
    )
    expect(trace.toolCalls.map((call) => call.callId)).toEqual(['search-call', 'fetch-call'])
    expect(trace.toolCalls[0]?.attemptId).toBe(trace.providerAttempts[0]?.attemptId)
    expect(trace.toolCalls[1]?.attemptId).toBe(trace.providerAttempts[0]?.attemptId)
    expect(trace.steps[0]).toEqual(
      expect.objectContaining({
        step: 1,
        providerAttemptIds: [trace.providerAttempts[0]?.attemptId],
        toolCallIds: ['search-call', 'fetch-call'],
        sourceIds: ['source:alpha'],
      }),
    )
    expect(trace.sources).toHaveLength(1)
    expect(trace.sources[0]).toMatchObject({
      sourceId: 'source:alpha',
      title: 'Alpha source',
      url: 'https://source.example/alpha',
      finalUrl: 'https://source.example/alpha',
      canonicalUrl: 'https://source.example/alpha',
      redirectChain: ['https://short.example/alpha'],
      contentDigest: traceDigest,
      domain: 'source.example',
      publishedAt: '2026-12-13T00:00:00.000Z',
      tool: 'websearch',
      step: 1,
      callId: 'search-call',
    })
    expect(trace.toolCalls.map((call) => call.sourceIds)).toEqual([
      ['source:alpha'],
      ['source:alpha'],
    ])
    expect(trace.recall).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'search',
          discoveredCount: 2,
          retainedCount: 1,
        }),
        expect.objectContaining({
          stage: 'fetch',
          discoveredCount: 1,
          retainedCount: 1,
        }),
      ]),
    )
    expect(trace.timingBreakdown.stages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: 'dns' }),
        expect.objectContaining({ stage: 'ttfb' }),
      ]),
    )

    const tracePath = join(rootDir, runId, 'trace.json')
    const persistedTraceText = await readFile(tracePath, 'utf8')
    expect(Buffer.byteLength(persistedTraceText, 'utf8')).toBe(trace.size.traceBytes)
    await rm(tracePath)
    await expect(store.loadTrace(runId)).resolves.toEqual(trace)
  })

  it('redacts secrets before persisting session, events, result, and trace files', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const secrets = [
      'input-bearer-secret',
      'tool-bearer-secret',
      'artifact-signature-secret',
      'diagnostic-query-secret',
    ] as const
    const registry = createToolRegistry()
    registry.register({
      name: 'secret-tool',
      description: 'Returns credentials for redaction testing.',
      parameters: { type: 'object' },
      execute() {
        return {
          content: `authorization: Bearer ${secrets[1]}`,
          artifactRefs: [`https://bucket.example/file?X-Amz-Signature=${secrets[2]}`],
          diagnostics: {
            url: `https://api.example/data?access_token=${secrets[3]}`,
          },
        }
      },
    })
    let providerStep = 0
    const loop = createAgentLoop({
      provider: {
        async request() {
          providerStep++
          if (providerStep === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'secret-call', name: 'secret-tool', arguments: {} }],
            }
          }
          return { type: 'final', content: 'safe answer' }
        },
      },
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(sessionId)
    const writer = await store.beginRun({ taskId, runId, sessionId, session })
    const result = await loop.run(
      session,
      `Use Bearer ${secrets[0]} to inspect the signed source.`,
      { taskId, runId },
    )
    await writer.commit(result)

    const files = await Promise.all([
      readFile(join(rootDir, runId, 'session.jsonl'), 'utf8'),
      readFile(join(rootDir, runId, 'events.jsonl'), 'utf8'),
      readFile(join(rootDir, runId, 'result.json'), 'utf8'),
      readFile(join(rootDir, runId, 'trace.json'), 'utf8'),
    ])
    for (const file of files) {
      for (const secret of secrets) {
        expect(file).not.toContain(secret)
      }
      expect(file).toContain('[REDACTED]')
    }

    const loaded = await store.loadRun(runId)
    for (const secret of secrets) {
      expect(JSON.stringify(loaded.result)).not.toContain(secret)
      expect(JSON.stringify(loaded.trace)).not.toContain(secret)
    }
  })

  it.each([
    [
      'failed',
      {
        async request() {
          throw new Error('persisted provider failure')
        },
      } satisfies Provider,
      undefined,
    ],
    [
      'max-steps-reached',
      {
        async request() {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'missing', arguments: {} }],
          } as const
        },
      } satisfies Provider,
      1,
    ],
  ])('persists %s results without a fabricated answer', async (status, provider, maxSteps) => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-${status}`, sessionId: `${sessionId}-${status}` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'produce a terminal result', {
      runId: ids.runId,
      ...(maxSteps === undefined ? {} : { maxSteps }),
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(loaded.result.status).toBe(status)
    expect(loaded.result).not.toHaveProperty('answer')
    expect(loaded.result).toEqual(result)
  })

  it('persists structured provider failure metadata', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-provider-failure`, sessionId: `${sessionId}-provider-failure` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider: {
        async request() {
          throw new ProviderRequestError('provider unavailable', {
            code: 'server-error',
            retryable: true,
            httpStatus: 503,
          })
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'persist a provider failure', {
      runId: ids.runId,
      providerRetry: {
        maxAttempts: 2,
        baseDelayMs: 0,
        maxDelayMs: 0,
        totalBudgetMs: 1_000,
        jitter: 'none',
      },
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'server-error',
        retryable: true,
        attempts: 2,
      }),
    )
    expect(loaded.result).toEqual(result)
    expect(loaded.events.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.failed',
      'provider.retry.scheduled',
      'provider.attempt.started',
      'provider.attempt.failed',
      'agent.failed',
    ])
  })

  it('persists usage, estimated cost, and run metrics', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-usage`, sessionId: `${sessionId}-usage` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider: {
        async request() {
          return {
            type: 'final',
            content: 'usage answer',
            usage: { inputTokens: 8, outputTokens: 5, totalTokens: 13 },
          }
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'record usage', {
      runId: ids.runId,
      costEstimator: () => 0.0042,
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result.usage).toEqual({
      inputTokens: 8,
      outputTokens: 5,
      totalTokens: 13,
      estimatedCostUsd: 0.0042,
    })
    expect(result.metrics).toEqual(
      expect.objectContaining({
        providerAttempts: 1,
        providerRetries: 0,
        toolCalls: 0,
      }),
    )
    expect(loaded.result).toEqual(result)
  })

  it('persists a cancelled run with its reason and without a fabricated result', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-cancelled`, sessionId: `${sessionId}-cancelled` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider: {
        async request() {
          throw new Error('cancelled provider must not be called')
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const controller = new AbortController()
    controller.abort('user')
    expect(controller.signal.aborted).toBe(true)

    const result = await loop.run(session, 'cancel this persisted run', {
      runId: ids.runId,
      signal: controller.signal,
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        toolCalls: [],
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result).not.toHaveProperty('error')
    expect(loaded.result).toEqual(result)
    expect(loaded.events.map((event) => event.type)).toEqual(['agent.started', 'agent.cancelled'])
  })

  it('persists and loads a structured tool timeout result', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-tool-timeout`, sessionId: `${sessionId}-tool-timeout` }
    const tool: ToolDefinition = {
      name: 'slow-tool',
      description: 'Never completes.',
      parameters: { type: 'object' },
      execute() {
        return new Promise(() => undefined)
      },
    }
    let step = 0
    const provider: Provider = {
      async request() {
        step++
        if (step === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'slow-call', name: 'slow-tool', arguments: {} }],
          }
        }
        return { type: 'final', content: 'timeout observed' }
      },
    }
    const registry = createToolRegistry()
    registry.register(tool)
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry, 5),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'observe a tool timeout', { runId: ids.runId })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(result.status).toBe('completed')
    expect(result.toolCalls?.[0]?.result).toEqual({
      content: 'tool timed out after 5ms',
      isError: true,
      errorCode: 'timeout',
    })
    expect(loaded.result).toEqual(result)
  })
})

describe('artifact-backed tool result persistence', () => {
  it('persists a bounded envelope and trace metadata while keeping the full result recoverable', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-bounded`, sessionId: `${sessionId}-bounded` }
    const content = `search result ${'evidence '.repeat(400)}marker-${'x'.repeat(500)}`
    const registry = createToolRegistry()
    registry.register({
      name: 'large-tool',
      description: 'Return a large result.',
      parameters: { type: 'object' },
      execute() {
        return { content }
      },
    })
    let providerStep = 0
    const provider: Provider = {
      async request() {
        providerStep++
        if (providerStep === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'large-call', name: 'large-tool', arguments: {} }],
          }
        }
        return { type: 'final', content: 'bounded answer' }
      },
    }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const loop = createAgentLoop({
      provider,
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })

    const result = await loop.run(session, 'collect a large result', {
      runId: ids.runId,
      resultBudget: { maxBytes: 80, maxEstimatedTokens: 20 },
      artifactStore: store,
      deduplicator: createToolResultDeduplicator(),
    })
    await writer.commit(result)

    const recorded = result.toolCalls[0]?.result
    const artifactRef = recorded?.artifactRefs?.[0]
    expect(recorded).toEqual(
      expect.objectContaining({
        truncated: true,
        rawResultBytes: Buffer.byteLength(content, 'utf8'),
        terminationReason: 'size-limit',
      }),
    )
    expect(recorded?.providerContextBytes).toBeLessThanOrEqual(80)
    expect(recorded?.estimatedTokens).toBeLessThanOrEqual(20)
    expect(recorded?.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(recorded?.contentSummary).toEqual(expect.any(String))
    expect(artifactRef).toMatch(/^\.artifacts\/sha256\//)
    expect(await store.get(artifactRef ?? '')).toBe(content)

    const runDirectory = join(rootDir, ids.runId)
    expect((await readdir(runDirectory)).sort()).toEqual([
      'events.jsonl',
      'result.json',
      'session.jsonl',
      'trace.json',
    ])
    const [sessionText, resultText, traceText] = await Promise.all([
      readFile(join(runDirectory, 'session.jsonl'), 'utf8'),
      readFile(join(runDirectory, 'result.json'), 'utf8'),
      readFile(join(runDirectory, 'trace.json'), 'utf8'),
    ])
    expect(sessionText).not.toContain(content)
    expect(resultText).not.toContain(content)
    expect(traceText).not.toContain(content)

    const loaded = await store.loadRun(ids.runId)
    const toolMessage = loaded.session.messages().find((message) => message.role === 'tool')
    expect(toolMessage).toEqual(
      expect.objectContaining({
        content: recorded?.content,
        isError: false,
        artifactRefs: recorded?.artifactRefs,
        contentDigest: recorded?.contentDigest,
        contentSummary: recorded?.contentSummary,
        truncated: true,
      }),
    )
    expect(loaded.trace.toolCalls[0]).toEqual(
      expect.objectContaining({
        rawResultBytes: Buffer.byteLength(content, 'utf8'),
        providerContextBytes: recorded?.providerContextBytes,
        estimatedTokens: recorded?.estimatedTokens,
        truncated: true,
        terminationReason: 'size-limit',
        contentDigest: recorded?.contentDigest,
        contentSummary: recorded?.contentSummary,
        artifactRefs: recorded?.artifactRefs,
      }),
    )
    expect(loaded.trace.size.artifactBytes).toBe(0)
  })

  it('uses content-addressed files and reports unsafe or invalid artifact operations', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const content = 'same artifact content '.repeat(100)

    const created = await store.put(content)
    const deduped = await store.put(content)
    expect(created).toMatchObject({ status: 'created', dedupeReason: 'new-content' })
    expect(deduped).toMatchObject({
      ref: created.ref,
      status: 'deduped',
      dedupeReason: 'same-content-hash',
    })
    expect(await store.get(created.ref)).toBe(content)

    await expect(store.put('')).rejects.toMatchObject({
      name: 'ArtifactStoreError',
      code: 'empty-artifact',
    })
    for (const invalidRef of [
      '../outside.txt',
      '/absolute.txt',
      '.artifacts/../outside.txt',
      '.artifacts/sha256//missing.txt',
    ]) {
      await expect(store.get(invalidRef)).rejects.toMatchObject({
        name: 'ArtifactStoreError',
        code: 'invalid-ref',
      })
    }

    const missingRef = `.artifacts/sha256/00/${'0'.repeat(64)}.txt`
    await expect(store.get(missingRef)).rejects.toMatchObject({
      name: 'ArtifactStoreError',
      code: 'read-failed',
    })

    const directoryRef = `.artifacts/sha256/cc/${'c'.repeat(64)}.txt`
    await mkdir(join(rootDir, directoryRef), { recursive: true })
    await expect(store.get(directoryRef)).rejects.toMatchObject({
      name: 'ArtifactStoreError',
      code: 'not-regular-file',
    })

    const conflictContent = 'conflict target content '.repeat(40)
    const conflict = await store.put(conflictContent)
    await writeFile(join(rootDir, conflict.ref), 'tampered content', 'utf8')
    await expect(store.put(conflictContent)).rejects.toMatchObject({
      name: 'ArtifactStoreError',
      code: 'dedupe-conflict',
    })
  })

  it('removes only orphaned artifacts that no run trace references', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-artifacts`, sessionId: `${sessionId}-artifacts` }
    const content = 'referenced artifact content '.repeat(200)
    const registry = createToolRegistry()
    registry.register({
      name: 'artifact-tool',
      description: 'Return artifact-backed content.',
      parameters: { type: 'object' },
      execute() {
        return { content }
      },
    })
    let providerStep = 0
    const loop = createAgentLoop({
      provider: {
        async request() {
          providerStep++
          if (providerStep === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'artifact-call', name: 'artifact-tool', arguments: {} }],
            }
          }
          return { type: 'final', content: 'artifact answer' }
        },
      },
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const result = await loop.run(session, 'persist an artifact', {
      runId: ids.runId,
      resultBudget: { maxBytes: 64 },
      artifactStore: store,
    })
    await writer.commit(result)

    const referencedRef = result.toolCalls[0]?.result.artifactRefs?.[0]
    expect(referencedRef).toBeDefined()
    const orphan = await store.put('orphan artifact content '.repeat(200))
    const cleanup = await store.cleanupOrphanedArtifacts()

    expect(cleanup.scanned).toBe(2)
    expect(cleanup.removed).toEqual([orphan.ref])
    expect(cleanup.retained).toEqual([referencedRef])
    expect(await store.get(referencedRef ?? '')).toBe(content)
    await expect(store.get(orphan.ref)).rejects.toMatchObject({
      name: 'ArtifactStoreError',
      code: 'read-failed',
    })
  })

  it('fails closed without deleting artifacts when any run cannot be loaded', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const orphan = await store.put('protected orphan artifact '.repeat(100))
    await mkdir(join(rootDir, 'broken-run'))

    await expect(store.cleanupOrphanedArtifacts()).rejects.toMatchObject({
      name: 'RunStoreError',
      code: 'invalid-record',
    })
    expect(await store.get(orphan.ref)).toBe('protected orphan artifact '.repeat(100))
  })

  it('preserves structured sources in the trace when result content is truncated', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-sources`, sessionId: `${sessionId}-sources` }
    const source = {
      sourceId: 'source:truncated',
      title: 'Truncated source',
      url: 'https://docs.example/truncated',
      domain: 'docs.example',
    }
    const registry = createToolRegistry()
    registry.register({
      name: 'websearch',
      description: 'Return a truncated search result.',
      parameters: { type: 'object' },
      execute() {
        return createToolResult(
          {
            content: JSON.stringify({
              results: [source],
              payload: `full result ${'payload '.repeat(300)}`,
            }),
            sources: [source],
          },
          { maxBytes: 64 },
        )
      },
    })
    let providerStep = 0
    const loop = createAgentLoop({
      provider: {
        async request() {
          providerStep++
          if (providerStep === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'search-call', name: 'websearch', arguments: {} }],
            }
          }
          return { type: 'final', content: 'source answer' }
        },
      },
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const result = await loop.run(session, 'preserve truncated sources', { runId: ids.runId })
    await writer.commit(result)

    const loaded = await store.loadRun(ids.runId)
    expect(loaded.trace.toolCalls[0]).toEqual(
      expect.objectContaining({
        truncated: true,
        contentDigest: result.toolCalls[0]?.result.contentDigest,
        sourceIds: ['source:truncated'],
      }),
    )
    expect(loaded.trace.sources).toContainEqual(
      expect.objectContaining({
        sourceId: 'source:truncated',
        title: 'Truncated source',
        url: 'https://docs.example/truncated',
        domain: 'docs.example',
        tool: 'websearch',
        step: 1,
        callId: 'search-call',
      }),
    )
    expect(loaded.trace.steps[0]?.sourceIds).toContain('source:truncated')
  })
})

describe('run trace budget and skipped tool records', () => {
  it('records the resolved budget profile and duplicate skips in the derived trace', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-budget`, sessionId: `${sessionId}-budget` }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    let request = 0
    const searchTool: ToolDefinition = {
      name: 'websearch',
      description: 'Search fixture.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
      execute(input, context) {
        const claim = context?.runState?.claimSearch(String(input.query))
        if (claim?.status === 'duplicate') {
          return createDuplicateToolResult(claim)
        }
        return { content: `results:${String(input.query)}` }
      },
    }
    const loop = createAgentLoop({
      provider: {
        async request() {
          request++
          if (request <= 2) {
            return {
              type: 'tool-calls',
              toolCalls: [
                {
                  id: `search-${request}`,
                  name: 'websearch',
                  arguments: { query: 'node.js fetch' },
                },
              ],
            }
          }
          return { type: 'final', content: 'done' }
        },
      },
      runtime: createToolRuntime(createToolRegistryWith(searchTool)),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const result = await loop.run(session, 'trace budget', {
      ...ids,
      budgetProfile: 'high-recall',
      budgetOverride: { maxSearches: 3 },
    })
    await writer.commit(result)
    const loaded = await store.loadRun(ids.runId)

    expect(loaded.trace.completionReason).toBe('completed')
    expect(loaded.trace.budget).toEqual({
      profile: 'high-recall',
      limits: {
        maxSearches: 3,
        maxFetches: 16,
        maxRedirects: 24,
        maxContextBytes: 65_536,
        maxContextTokens: 16_384,
        maxRetrievalRounds: 3,
        maxWallTimeMs: 120_000,
        maxParallelReadOnlyCalls: 3,
      },
      toolProfile: {
        maxSearchSnippetBytes: 640,
        maxSearchResultBytes: 8_192,
        maxSearchTimeoutMs: 20_000,
        maxFetchTextBytes: 6_000,
        maxExtractBytes: 8_192,
        maxExtractCalls: 12,
        maxExtractCallsPerSnapshot: 4,
        maxFetchPayloadBytes: 16_384,
        maxFetchSegments: 24,
        maxFetchNavigationLinks: 16,
        maxFetchNavigationBytes: 1_600,
        maxFetchSegmentPreviewBytes: 128,
        maxFetchTimeoutMs: 20_000,
        maxToolTimeoutMs: 30_000,
      },
    })
    expect(loaded.trace.toolCalls.map((call) => call.status)).toEqual(['completed', 'skipped'])
    expect(loaded.trace.toolCalls[1]).toEqual(
      expect.objectContaining({
        status: 'skipped',
        skipReason: 'duplicate',
        duplicate: 'exact',
        duplicateOf: expect.any(String),
        duplicateSimilarity: 1,
      }),
    )
  })
})

describe('run store source identity compatibility', () => {
  it('loads legacy structured sources that lack extended identity fields', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-legacy`, sessionId: `${sessionId}-legacy` }
    const source = {
      sourceId: 'legacy-source',
      title: 'Legacy source',
      url: 'https://legacy.example/article',
      publishedAt: '2026-12-01T00:00:00.000Z',
    }
    const tool: ToolDefinition = {
      name: 'websearch',
      description: 'Legacy source fixture.',
      parameters: { type: 'object' },
      execute() {
        return {
          content: JSON.stringify({ results: [source] }),
          sources: [source],
        }
      },
    }
    let request = 0
    const loop = createAgentLoop({
      provider: {
        async request() {
          request++
          if (request === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'legacy-call', name: 'websearch', arguments: {} }],
            }
          }
          return { type: 'final', content: 'legacy loaded' }
        },
      },
      runtime: createToolRuntime(createToolRegistryWith(tool)),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const result = await loop.run(session, 'load legacy source', ids)
    await writer.commit(result)

    const loaded = await store.loadRun(ids.runId)

    expect(loaded.result.toolCalls?.[0]?.result.sources).toEqual([source])
  })

  it.each([
    ['contentDigest', { contentDigest: 'not-a-sha256-digest' }],
    ['redirectChain', { redirectChain: ['https://example.com/a', 42] }],
    ['canonicalUrl', { canonicalUrl: 'not a valid url' }],
    ['updatedAt', { updatedAt: 'not-a-timestamp' }],
  ])('rejects a malformed %s in a new structured source', async (label, invalidFields) => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = {
      runId: `${runId}-invalid-${label}`,
      sessionId: `${sessionId}-invalid-${label}`,
    }
    const source = {
      sourceId: 'invalid-source',
      title: 'Invalid source',
      url: 'https://example.com/invalid',
      ...invalidFields,
    }
    const tool: ToolDefinition = {
      name: 'websearch',
      description: 'Invalid source fixture.',
      parameters: { type: 'object' },
      execute() {
        return {
          content: '{}',
          sources: [source as never],
        }
      },
    }
    let request = 0
    const loop = createAgentLoop({
      provider: {
        async request() {
          request++
          if (request === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [{ id: 'invalid-call', name: 'websearch', arguments: {} }],
            }
          }
          return { type: 'final', content: 'invalid recorded' }
        },
      },
      runtime: createToolRuntime(createToolRegistryWith(tool)),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const result = await loop.run(session, 'record invalid source', ids)
    await writer.commit(result)

    await expect(store.loadRun(ids.runId)).rejects.toMatchObject({
      name: 'RunStoreError',
      code: 'invalid-record',
    })
  })

  it('loads a faithful legacy trace generated before source identity merging', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: `${runId}-legacy-trace`, sessionId: `${sessionId}-legacy-trace` }
    const url = 'https://legacy.example/article'
    const tools: readonly ToolDefinition[] = [
      {
        name: 'websearch',
        description: 'Legacy search fixture.',
        parameters: { type: 'object' },
        execute() {
          return {
            content: JSON.stringify({ results: [{ title: 'Legacy', url }] }),
            sources: [{ sourceId: 'legacy:search', title: 'Legacy', url }],
          }
        },
      },
      {
        name: 'fetch_page',
        description: 'Legacy fetch fixture.',
        parameters: { type: 'object' },
        execute() {
          return {
            content: JSON.stringify({ finalUrl: url, title: 'Legacy page' }),
            artifactRefs: ['legacy-artifact'],
          }
        },
      },
    ]
    let request = 0
    const registry = createToolRegistry()
    for (const tool of tools) registry.register(tool)
    const loop = createAgentLoop({
      provider: {
        async request() {
          request++
          if (request === 1) {
            return {
              type: 'tool-calls',
              toolCalls: [
                { id: 'legacy-search', name: 'websearch', arguments: { query: 'legacy' } },
                { id: 'legacy-fetch', name: 'fetch_page', arguments: { url } },
              ],
            }
          }
          return { type: 'final', content: 'legacy trace loaded' }
        },
      },
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const result = await loop.run(session, 'legacy trace', ids)
    await writer.commit(result)
    const legacyTrace = createLegacyRunTrace({
      runId: ids.runId,
      sessionRecords: session.records(),
      result,
    })
    await writeFile(join(rootDir, ids.runId, 'trace.json'), serializeRunTrace(legacyTrace), 'utf8')

    await expect(store.loadTrace(ids.runId)).resolves.toEqual(legacyTrace)
  })
})

function createToolRegistryWith(tool: ToolDefinition) {
  const registry = createToolRegistry()
  registry.register(tool)
  return registry
}
