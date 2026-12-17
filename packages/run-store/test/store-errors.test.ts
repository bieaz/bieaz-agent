import { access, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
  ProviderRequestError,
} from '@crawler-agent/core/index.js'
import type {
  AgentEventMap,
  Provider,
  RunEventRecord,
  ToolDefinition,
} from '@crawler-agent/core/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import { createJsonlRunStore, RunStoreError } from '../src/index.js'
import type { RunStoreErrorCode } from '../src/index.js'

const runId = '00000000-0000-4000-8000-000000000011'
const sessionId = '00000000-0000-4000-8000-000000000012'
const temporaryDirectories: string[] = []
let idCounter = 20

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
          toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'stored' } }],
        }
      }
      return { type: 'final', content: 'stored answer' }
    },
  }
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-run-store-errors-'))
  temporaryDirectories.push(directory)
  return directory
}

function nextId(): string {
  return `00000000-0000-4000-8000-${String(idCounter++).padStart(12, '0')}`
}

async function persistValidRun(
  store: ReturnType<typeof createJsonlRunStore>,
  ids: { readonly runId: string; readonly sessionId: string } = {
    runId: nextId(),
    sessionId: nextId(),
  },
) {
  const registry = createToolRegistry()
  registry.register(echoTool)
  const loop = createAgentLoop({
    provider: scriptedProvider(),
    runtime: createToolRuntime(registry),
    events: createEventDispatcher<AgentEventMap>(),
  })
  const session = createSession(ids.sessionId)
  const writer = await store.beginRun({ ...ids, session })
  const result = await loop.run(session, 'persist a valid run', { runId: ids.runId })
  await writer.commit(result)
  return { ids, session, writer, result }
}

async function persistCancelledRun(
  store: ReturnType<typeof createJsonlRunStore>,
  ids: { readonly runId: string; readonly sessionId: string } = {
    runId: nextId(),
    sessionId: nextId(),
  },
) {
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
  const result = await loop.run(session, 'cancelled run', {
    runId: ids.runId,
    signal: controller.signal,
  })
  await writer.commit(result)
  return { ids, session, writer, result }
}

async function persistProviderFailure(
  store: ReturnType<typeof createJsonlRunStore>,
  ids: { readonly runId: string; readonly sessionId: string } = {
    runId: nextId(),
    sessionId: nextId(),
  },
) {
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
  const result = await loop.run(session, 'provider failure', {
    runId: ids.runId,
    providerRetry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0, jitter: 'none' },
  })
  await writer.commit(result)
  return { ids, session, writer, result }
}

async function expectStoreError(
  operation: Promise<unknown>,
  code: RunStoreErrorCode,
): Promise<void> {
  await expect(operation).rejects.toMatchObject({ name: 'RunStoreError', code })
}

async function updateJsonFile(path: string, update: (value: Record<string, unknown>) => void) {
  const value = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  update(value)
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function updateJsonlFile(
  path: string,
  update: (record: Record<string, unknown>, index: number) => void,
) {
  const records = (await readFile(path, 'utf8'))
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
  records.forEach(update)
  await writeFile(path, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8')
}

async function updateFailedRun(
  rootDir: string,
  ids: { readonly runId: string },
  update: (value: Record<string, unknown>) => void,
) {
  await updateJsonFile(join(rootDir, ids.runId, 'result.json'), update)
  await updateJsonlFile(join(rootDir, ids.runId, 'session.jsonl'), (record) => {
    if (record.kind === 'run') {
      update(record.run as Record<string, unknown>)
    }
  })
}

async function updatePersistedRun(
  rootDir: string,
  ids: { readonly runId: string },
  update: (value: Record<string, unknown>) => void,
) {
  await updateJsonFile(join(rootDir, ids.runId, 'result.json'), update)
  await updateJsonlFile(join(rootDir, ids.runId, 'session.jsonl'), (record) => {
    if (record.kind === 'run') {
      update(record.run as Record<string, unknown>)
    }
  })
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('jsonl run store errors', () => {
  it('replays persisted events in order without executing tools', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const execute = vi.fn((input: Record<string, unknown>) => ({
      content: `echo:${String(input.value)}`,
    }))
    const echoTool: ToolDefinition = {
      name: 'echo',
      description: 'Echo the input.',
      parameters: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
      },
      execute,
    }
    const registry = createToolRegistry()
    registry.register(echoTool)
    const loop = createAgentLoop({
      provider: scriptedProvider(),
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const session = createSession(sessionId)
    const writer = await store.beginRun({ runId, sessionId, session })
    const result = await loop.run(session, 'persist then replay', { runId })
    await writer.commit(result)
    const callsBeforeReplay = execute.mock.calls.length
    const replayedEvents: RunEventRecord[] = []
    const loaded = await store.loadRun(runId)

    const replayed = await store.replayRun(runId, {
      onEvent(event) {
        replayedEvents.push(event)
      },
    })

    expect(replayedEvents.map((event) => event.type)).toEqual(
      loaded.events.map((event) => event.type),
    )
    expect(replayedEvents.map((event) => event.seq)).toEqual(
      loaded.events.map((event) => event.seq),
    )
    expect(replayed.result.status).toBe(loaded.result.status)
    expect(replayed.result.answer).toBe(loaded.result.answer)
    expect(execute).toHaveBeenCalledTimes(callsBeforeReplay)
    await expect(
      store.replayRun(runId, {
        onEvent() {
          throw new Error('replay failed')
        },
      }),
    ).rejects.toThrow('replay failed')
  })

  it('rejects unsafe run ids before filesystem access', async () => {
    const rootDir = await createTemporaryDirectory()
    const occupiedRoot = join(rootDir, 'not-a-directory')
    await writeFile(occupiedRoot, 'occupied', 'utf8')
    const store = createJsonlRunStore({ rootDir: occupiedRoot })

    const unsafeSessionId = nextId()
    await expectStoreError(
      store.beginRun({
        runId: '../outside',
        sessionId: unsafeSessionId,
        session: createSession(unsafeSessionId),
      }),
      'invalid-run-id',
    )
    await expectStoreError(store.loadRun('..\\outside'), 'invalid-run-id')
  })

  it('rejects missing and malformed JSONL records', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const missingRunId = nextId()

    await expectStoreError(store.loadRun(missingRunId), 'run-not-found')

    const { ids } = await persistValidRun(store)
    const sessionPath = join(rootDir, ids.runId, 'session.jsonl')
    await writeFile(sessionPath, '{"seq":1,"kind":"message"', 'utf8')

    await expectStoreError(store.loadRun(ids.runId), 'invalid-record')
  })

  it('distinguishes a missing run directory from an incomplete run directory', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })

    await expectStoreError(store.loadRun(nextId()), 'run-not-found')

    for (const fileName of ['session.jsonl', 'events.jsonl', 'result.json']) {
      const { ids } = await persistValidRun(store)
      await rm(join(rootDir, ids.runId, fileName))
      await expectStoreError(store.loadRun(ids.runId), 'invalid-record')
    }
  })

  it('rejects malformed persisted message, run, and result shapes', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })

    const messageRun = await persistValidRun(store)
    await updateJsonlFile(join(rootDir, messageRun.ids.runId, 'session.jsonl'), (record) => {
      if (record.kind === 'message') {
        record.message = { role: 'assistant', content: 'bad tool calls', toolCalls: 'not-an-array' }
      }
    })
    await expectStoreError(store.loadRun(messageRun.ids.runId), 'invalid-record')

    const runRecordRun = await persistValidRun(store)
    await updateJsonlFile(join(rootDir, runRecordRun.ids.runId, 'session.jsonl'), (record) => {
      if (record.kind === 'run') {
        ;(record.run as Record<string, unknown>).steps = 'not-a-number'
      }
    })
    await expectStoreError(store.loadRun(runRecordRun.ids.runId), 'invalid-record')

    const resultRun = await persistValidRun(store)
    await updateJsonFile(join(rootDir, resultRun.ids.runId, 'result.json'), (result) => {
      result.toolCalls = [{}]
    })
    await expectStoreError(store.loadRun(resultRun.ids.runId), 'invalid-record')
  })

  it('rejects persisted tool calls whose arguments are not an object', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const malformedRun = await persistValidRun(store)

    await updateJsonlFile(join(rootDir, malformedRun.ids.runId, 'session.jsonl'), (record) => {
      if (record.kind === 'message') {
        const message = record.message as Record<string, unknown>
        const toolCalls = message.toolCalls as Record<string, unknown>[] | undefined
        if (toolCalls?.[0]) {
          toolCalls[0].arguments = []
        }
      }
    })

    await expectStoreError(store.loadRun(malformedRun.ids.runId), 'invalid-record')
  })

  it('rejects failed runs that carry a successful answer', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const failedRun = await persistValidRun(store)
    const resultPath = join(rootDir, failedRun.ids.runId, 'result.json')
    const sessionPath = join(rootDir, failedRun.ids.runId, 'session.jsonl')

    await updateJsonFile(resultPath, (result) => {
      result.status = 'failed'
      result.error = 'failed after persistence'
      result.answer = 'must not be present'
    })
    await updateJsonlFile(sessionPath, (record) => {
      if (record.kind === 'run') {
        const run = record.run as Record<string, unknown>
        run.status = 'failed'
        run.error = 'failed after persistence'
        run.answer = 'must not be present'
      }
    })

    await expectStoreError(store.loadRun(failedRun.ids.runId), 'invalid-record')
  })

  it('rejects a Session whose id differs from the declared session id', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: nextId(), sessionId: nextId() }

    await expectStoreError(
      store.beginRun({ ...ids, session: createSession(nextId()) }),
      'invalid-record',
    )
    expect(await readdir(rootDir)).toEqual([])
  })

  it('rejects committing a result from a different Session', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const ids = { runId: nextId(), sessionId: nextId() }
    const session = createSession(ids.sessionId)
    const writer = await store.beginRun({ ...ids, session })
    const registry = createToolRegistry()
    registry.register(echoTool)
    const loop = createAgentLoop({
      provider: scriptedProvider(),
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const result = await loop.run(createSession(ids.sessionId), 'run against another session', {
      runId: ids.runId,
    })

    await expectStoreError(writer.commit(result), 'inconsistent-run')
    expect(await readdir(rootDir)).toEqual([])
    await expect(access(join(rootDir, ids.runId))).rejects.toThrow()
  })

  it('rejects duplicate run directories without overwriting', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const first = await persistValidRun(store)
    const runDirectory = join(rootDir, first.ids.runId)
    const originalFiles = await Promise.all([
      readFile(join(runDirectory, 'session.jsonl'), 'utf8'),
      readFile(join(runDirectory, 'events.jsonl'), 'utf8'),
      readFile(join(runDirectory, 'result.json'), 'utf8'),
    ])
    const registry = createToolRegistry()
    registry.register(echoTool)
    const loop = createAgentLoop({
      provider: scriptedProvider(),
      runtime: createToolRuntime(registry),
      events: createEventDispatcher<AgentEventMap>(),
    })
    const duplicateSessionId = nextId()
    const duplicateSession = createSession(duplicateSessionId)
    const duplicateWriter = await store.beginRun({
      runId: first.ids.runId,
      sessionId: duplicateSessionId,
      session: duplicateSession,
    })
    const duplicateResult = await loop.run(duplicateSession, 'duplicate run', {
      runId: first.ids.runId,
    })

    await expectStoreError(duplicateWriter.commit(duplicateResult), 'write-failed')
    expect(
      await Promise.all([
        readFile(join(runDirectory, 'session.jsonl'), 'utf8'),
        readFile(join(runDirectory, 'events.jsonl'), 'utf8'),
        readFile(join(runDirectory, 'result.json'), 'utf8'),
      ]),
    ).toEqual(originalFiles)
  })

  it('rejects mismatched identities and event sequences', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const identityRun = await persistValidRun(store)
    const identityResultPath = join(rootDir, identityRun.ids.runId, 'result.json')
    await updateJsonFile(identityResultPath, (result) => {
      result.runId = nextId()
    })
    await expectStoreError(store.loadRun(identityRun.ids.runId), 'inconsistent-run')

    const sequenceRun = await persistValidRun(store)
    const sequenceEventsPath = join(rootDir, sequenceRun.ids.runId, 'events.jsonl')
    await updateJsonlFile(sequenceEventsPath, (event, index) => {
      if (index === 1) {
        event.seq = 99
      }
    })
    await expectStoreError(store.loadRun(sequenceRun.ids.runId), 'invalid-record')

    const snapshotRun = await persistValidRun(store)
    const snapshotResultPath = join(rootDir, snapshotRun.ids.runId, 'result.json')
    await updateJsonFile(snapshotResultPath, (result) => {
      const events = result.events as Record<string, unknown>[]
      events.reverse()
    })
    await expectStoreError(store.loadRun(snapshotRun.ids.runId), 'inconsistent-run')
  })

  it('rejects invalid, inconsistent, and unredacted persisted traces', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })

    const wrongVersion = await persistValidRun(store)
    await updateJsonFile(join(rootDir, wrongVersion.ids.runId, 'trace.json'), (trace) => {
      trace.schemaVersion = 2
    })
    await expectStoreError(store.loadTrace(wrongVersion.ids.runId), 'invalid-record')

    const wrongSequence = await persistValidRun(store)
    await updateJsonFile(join(rootDir, wrongSequence.ids.runId, 'trace.json'), (trace) => {
      const events = trace.events as Record<string, unknown>[]
      if (events[1] !== undefined) {
        events[1].seq = 99
      }
    })
    await expectStoreError(store.loadRun(wrongSequence.ids.runId), 'invalid-record')

    const unredacted = await persistValidRun(store)
    await updateJsonFile(join(rootDir, unredacted.ids.runId, 'trace.json'), (trace) => {
      const events = trace.events as Record<string, unknown>[]
      const payload = events[0]?.payload as Record<string, unknown> | undefined
      if (payload !== undefined) {
        payload.input = 'Bearer raw-trace-secret'
      }
    })
    await expectStoreError(store.loadTrace(unredacted.ids.runId), 'invalid-record')
  })

  it('rejects a final answer inconsistent with the Session', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistValidRun(store)
    const resultPath = join(rootDir, stored.ids.runId, 'result.json')
    await updateJsonFile(resultPath, (result) => {
      result.answer = 'tampered answer'
    })

    await expectStoreError(store.loadRun(stored.ids.runId), 'inconsistent-run')
  })

  it('rejects cancelled runs without a valid reason or with terminal payloads', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })

    const missingReason = await persistCancelledRun(store)
    await updateJsonFile(join(rootDir, missingReason.ids.runId, 'result.json'), (result) => {
      delete result.cancelReason
    })
    await updateJsonlFile(join(rootDir, missingReason.ids.runId, 'session.jsonl'), (record) => {
      if (record.kind === 'run') {
        delete (record.run as Record<string, unknown>).cancelReason
      }
    })
    await expectStoreError(store.loadRun(missingReason.ids.runId), 'invalid-record')

    const withAnswer = await persistCancelledRun(store)
    await updateJsonFile(join(rootDir, withAnswer.ids.runId, 'result.json'), (result) => {
      result.answer = 'must not be present'
    })
    await updateJsonlFile(join(rootDir, withAnswer.ids.runId, 'session.jsonl'), (record) => {
      if (record.kind === 'run') {
        ;(record.run as Record<string, unknown>).answer = 'must not be present'
      }
    })
    await expectStoreError(store.loadRun(withAnswer.ids.runId), 'invalid-record')

    const withError = await persistCancelledRun(store)
    await updateJsonFile(join(rootDir, withError.ids.runId, 'result.json'), (result) => {
      result.error = 'must not be present'
    })
    await updateJsonlFile(join(rootDir, withError.ids.runId, 'session.jsonl'), (record) => {
      if (record.kind === 'run') {
        ;(record.run as Record<string, unknown>).error = 'must not be present'
      }
    })
    await expectStoreError(store.loadRun(withError.ids.runId), 'invalid-record')
  })

  it('loads legacy failed runs without structured provider metadata', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistProviderFailure(store)
    await updateFailedRun(rootDir, stored.ids, (result) => {
      delete result.errorCode
      delete result.retryable
      delete result.attempts
    })

    const loaded = await store.loadRun(stored.ids.runId)

    expect(loaded.result).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: 'provider unavailable',
      }),
    )
    expect(loaded.result).not.toHaveProperty('errorCode')
    expect(loaded.result).not.toHaveProperty('retryable')
    expect(loaded.result).not.toHaveProperty('attempts')
  })

  it.each([
    ['errorCode', (result: Record<string, unknown>) => (result.errorCode = 'unsupported')],
    ['retryable', (result: Record<string, unknown>) => (result.retryable = 'yes')],
    ['attempts', (result: Record<string, unknown>) => (result.attempts = 0)],
    ['attempts', (result: Record<string, unknown>) => (result.attempts = 1.5)],
    ['partial metadata', (result: Record<string, unknown>) => delete result.retryable],
  ])('rejects failed runs with invalid %s metadata', async (_field, mutate) => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistProviderFailure(store)
    await updateFailedRun(rootDir, stored.ids, mutate)

    await expectStoreError(store.loadRun(stored.ids.runId), 'invalid-record')
  })

  it('rejects unknown structured tool error codes', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistValidRun(store)
    await updateJsonFile(join(rootDir, stored.ids.runId, 'result.json'), (result) => {
      const toolCalls = result.toolCalls as Array<Record<string, unknown>>
      const toolResult = toolCalls[0]?.result as Record<string, unknown> | undefined
      if (toolResult) {
        toolResult.errorCode = 'unsupported'
      }
    })

    await expectStoreError(store.loadRun(stored.ids.runId), 'invalid-record')
  })

  it('loads legacy completed runs without usage or metrics', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistValidRun(store)
    await updatePersistedRun(rootDir, stored.ids, (result) => {
      delete result.usage
      delete result.metrics
    })

    const loaded = await store.loadRun(stored.ids.runId)

    expect(loaded.result).not.toHaveProperty('usage')
    expect(loaded.result).not.toHaveProperty('metrics')
  })

  it('accepts resource-limit as a structured failed-run error code', async () => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistProviderFailure(store)
    await updatePersistedRun(rootDir, stored.ids, (result) => {
      result.errorCode = 'resource-limit'
      result.retryable = false
    })

    const loaded = await store.loadRun(stored.ids.runId)

    expect(loaded.result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'resource-limit',
        retryable: false,
      }),
    )
  })

  it.each([
    [
      'negative input tokens',
      (result: Record<string, unknown>) => {
        result.usage = { inputTokens: -1 }
      },
    ],
    [
      'fractional output tokens',
      (result: Record<string, unknown>) => {
        result.usage = { outputTokens: 1.5 }
      },
    ],
    [
      'non-numeric total tokens',
      (result: Record<string, unknown>) => {
        result.usage = { totalTokens: '12' }
      },
    ],
    [
      'negative estimated cost',
      (result: Record<string, unknown>) => {
        result.usage = { inputTokens: 1, estimatedCostUsd: -0.1 }
      },
    ],
    [
      'non-finite estimated cost',
      (result: Record<string, unknown>) => {
        result.usage = { inputTokens: 1, estimatedCostUsd: null }
      },
    ],
    [
      'missing metric',
      (result: Record<string, unknown>) => {
        delete (result.metrics as Record<string, unknown>).providerRetries
      },
    ],
    [
      'negative metric',
      (result: Record<string, unknown>) => {
        ;(result.metrics as Record<string, unknown>).toolDurationMs = -1
      },
    ],
    [
      'fractional metric count',
      (result: Record<string, unknown>) => {
        ;(result.metrics as Record<string, unknown>).providerAttempts = 1.5
      },
    ],
  ])('rejects invalid persisted usage or metrics: %s', async (_label, mutate) => {
    const rootDir = await createTemporaryDirectory()
    const store = createJsonlRunStore({ rootDir })
    const stored = await persistValidRun(store)
    await updateJsonFile(join(rootDir, stored.ids.runId, 'result.json'), mutate)

    await expectStoreError(store.loadRun(stored.ids.runId), 'invalid-record')
  })
})
