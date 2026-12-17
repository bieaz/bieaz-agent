import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
  ProviderRequestError,
} from '../../core/src/index.js'
import type {
  AgentEventMap,
  LlmRequest,
  Provider,
  SessionRecord,
  ToolDefinition,
} from '@crawler-agent/core/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import { createJsonlRunStore } from '@crawler-agent/run-store/index.js'
import { createJsonTaskStore, createTaskManager, createTaskScheduler } from '../src/index.js'
import type { TaskCheckpoint } from '../src/index.js'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function userInput(request: LlmRequest): string {
  return [...request.messages].reverse().find((message) => message.role === 'user')?.content ?? ''
}

async function createEnvironment(options: {
  readonly provider: Provider
  readonly maxConcurrentRuns?: number
  readonly maxQueueLength?: number
  readonly tool?: ToolDefinition
}) {
  const rootDir = await mkdtemp(join(tmpdir(), 'crawler-task-scheduler-'))
  temporaryDirectories.push(rootDir)
  const taskStore = createJsonTaskStore({ rootDir: join(rootDir, 'tasks') })
  const runStore = createJsonlRunStore({ rootDir: join(rootDir, 'runs') })
  const events = createEventDispatcher<AgentEventMap>()
  const registry = createToolRegistry()
  if (options.tool !== undefined) {
    registry.register(options.tool)
  }
  const loop = createAgentLoop({
    provider: options.provider,
    runtime: createToolRuntime(registry),
    events,
  })
  let taskSequence = 0
  const scheduler = createTaskScheduler({
    taskStore,
    runStore,
    loop,
    events,
    maxConcurrentRuns: options.maxConcurrentRuns ?? 1,
    maxQueueLength: options.maxQueueLength ?? 10,
    taskIdFactory: () => `task-${++taskSequence}`,
  })
  return { rootDir, taskStore, runStore, events, scheduler, loop, registry }
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  throw new Error('condition was not reached')
}

describe('task scheduler', () => {
  it('runs FIFO with a concurrency limit and rejects a full queue', async () => {
    const gates = new Map<string, Deferred<void>>()
    const started: string[] = []
    const provider: Provider = {
      async request(request) {
        const input = userInput(request)
        started.push(input)
        const gate = deferred<void>()
        gates.set(input, gate)
        await gate.promise
        return { type: 'final', content: `done:${input}` }
      },
    }
    const environment = await createEnvironment({
      provider,
      maxConcurrentRuns: 1,
      maxQueueLength: 1,
    })

    const first = await environment.scheduler.enqueue('first')
    expect(first.ok).toBe(true)
    await waitUntil(() => started.length === 1)

    const second = await environment.scheduler.enqueue('second')
    expect(second.ok).toBe(true)
    const rejected = await environment.scheduler.enqueue('third')
    expect(rejected).toEqual({ ok: false, code: 'queue-full' })
    expect(started).toEqual(['first'])

    gates.get('first')?.resolve()
    await waitUntil(() => started.length === 2)
    expect(started).toEqual(['first', 'second'])
    gates.get('second')?.resolve()
    await environment.scheduler.waitForIdle()

    expect((await environment.scheduler.waitFor('task-1')).status).toBe('completed')
    expect((await environment.scheduler.waitFor('task-2')).status).toBe('completed')
    expect((await environment.taskStore.listTasks()).map((task) => task.taskId)).toEqual([
      'task-1',
      'task-2',
    ])
    await environment.scheduler.dispose()
  })

  it('marks a stop during an in-flight tool as resume-unsafe', async () => {
    const toolStarted = deferred<void>()
    const provider: Provider = {
      async request() {
        return {
          type: 'tool-calls',
          toolCalls: [{ id: 'call-1', name: 'slow', arguments: {} }],
        }
      },
    }
    const slowTool: ToolDefinition = {
      name: 'slow',
      description: 'Never finishes.',
      parameters: { type: 'object', properties: {} },
      execute() {
        toolStarted.resolve()
        return new Promise(() => undefined)
      },
    }
    const environment = await createEnvironment({ provider, tool: slowTool })

    const enqueued = await environment.scheduler.enqueue('slow task')
    expect(enqueued.ok).toBe(true)
    await toolStarted.promise

    const stopped = await environment.scheduler.stop('task-1')
    expect(stopped).toEqual(
      expect.objectContaining({ ok: true, task: expect.objectContaining({ status: 'cancelled' }) }),
    )
    const checkpoint = await environment.taskStore.loadCheckpoint('task-1')
    expect(checkpoint?.resumeUnsafe).toBe(true)

    await expect(environment.scheduler.resume('task-1')).resolves.toEqual({
      ok: false,
      code: 'resume-unsafe',
    })
    await environment.scheduler.dispose()
  })

  it('resumes safely from the checkpoint with a new run and session', async () => {
    const secondProviderStarted = deferred<void>()
    let requests = 0
    let resumedMessages: readonly unknown[] = []
    const provider: Provider = {
      async request(request) {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'one' } }],
          }
        }
        if (requests === 2) {
          secondProviderStarted.resolve()
          return new Promise(() => undefined)
        }
        resumedMessages = request.messages
        return { type: 'final', content: 'resumed' }
      },
    }
    const echo: ToolDefinition = {
      name: 'echo',
      description: 'Echo.',
      parameters: { type: 'object', properties: { value: { type: 'string' } } },
      execute(input) {
        return { content: String(input.value) }
      },
    }
    const environment = await createEnvironment({ provider, tool: echo })

    await environment.scheduler.enqueue('safe task')
    await secondProviderStarted.promise
    const stopped = await environment.scheduler.stop('task-1')
    expect(stopped).toEqual(expect.objectContaining({ ok: true }))

    const resumed = await environment.scheduler.resume('task-1')
    expect(resumed.ok).toBe(true)
    const completed = await environment.scheduler.waitFor('task-1')

    expect(completed).toEqual(
      expect.objectContaining({
        status: 'completed',
        runIds: ['task-1-run-1', 'task-1-run-2'],
      }),
    )
    expect(
      resumedMessages.filter((message) => (message as { role?: string }).role === 'user'),
    ).toHaveLength(1)
    expect(requests).toBe(3)
    await environment.scheduler.dispose()
  })

  it('reconciles an orphaned running task as failed without auto resume', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'crawler-task-reconcile-'))
    temporaryDirectories.push(rootDir)
    const taskStore = createJsonTaskStore({ rootDir: join(rootDir, 'tasks') })
    const manager = createTaskManager({ store: taskStore, idFactory: () => 'task-1' })
    await manager.createTask('interrupted')
    await manager.beginRun('task-1', 'run-1')
    const sessionRecords: readonly SessionRecord[] = (() => {
      const session = createSession('session-1')
      session.appendMessage({ role: 'system', content: 'system' })
      session.appendMessage({ role: 'user', content: 'interrupted' })
      return session.records()
    })()
    const checkpoint: TaskCheckpoint = {
      taskId: 'task-1',
      runId: 'run-1',
      sessionId: 'session-1',
      reason: 'initial-input',
      createdAt: '2026-12-09T00:00:00.000Z',
      sessionRecords,
      events: [],
      steps: 0,
      providerRequests: 0,
      toolCalls: 0,
      resumeUnsafe: false,
    }
    await taskStore.saveCheckpoint('task-1', checkpoint)

    const events = createEventDispatcher<AgentEventMap>()
    const loop = createAgentLoop({
      provider: {
        async request() {
          return { type: 'final', content: 'unused' }
        },
      },
      runtime: createToolRuntime(createToolRegistry()),
      events,
    })
    const scheduler = createTaskScheduler({
      taskStore,
      runStore: createJsonlRunStore({ rootDir: join(rootDir, 'runs') }),
      loop,
      events,
      runIdFactory: () => 'reconciled-run',
    })

    const reconciled = await scheduler.reconcile()
    expect(reconciled).toEqual([
      expect.objectContaining({
        taskId: 'task-1',
        status: 'failed',
        failureReason: 'interrupted',
      }),
    ])
    expect((await taskStore.loadTask('task-1')).status).toBe('failed')
    expect(await taskStore.loadCheckpoint('task-1')).toEqual(checkpoint)
    await scheduler.dispose()
  })

  it('dispose cancels queued tasks and settles their completion promises', async () => {
    let notifyStarted!: () => void
    const providerStarted = new Promise<void>((resolve) => {
      notifyStarted = resolve
    })
    const provider: Provider = {
      async request(_request, options) {
        notifyStarted()
        await new Promise<void>((resolve) => {
          options?.signal?.addEventListener('abort', () => resolve(), { once: true })
        })
        return { type: 'final', content: 'unexpected' }
      },
    }
    const environment = await createEnvironment({
      provider,
      maxConcurrentRuns: 1,
    })

    await environment.scheduler.enqueue('first')
    await environment.scheduler.enqueue('queued')
    await providerStarted

    await expect(withTimeout(environment.scheduler.dispose(), 100)).resolves.toBeUndefined()

    const queued = await environment.taskStore.loadTask('task-2')
    expect(queued).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'shutdown',
      }),
    )
  })

  it('aggregates usage, metrics, and estimated cost across task retries', async () => {
    let requests = 0
    const provider: Provider = {
      async request() {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: {} }],
            usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
          }
        }
        if (requests === 2) {
          throw new ProviderRequestError('temporary provider failure', {
            code: 'server-error',
            retryable: false,
          })
        }
        return {
          type: 'final',
          content: 'done',
          usage: { inputTokens: 4, outputTokens: 3, totalTokens: 7 },
        }
      },
    }
    const echo: ToolDefinition = {
      name: 'echo',
      description: 'Echo.',
      parameters: { type: 'object', properties: {} },
      execute() {
        return { content: 'ok' }
      },
    }
    const environment = await createEnvironment({ provider, tool: echo })
    const scheduler = createTaskScheduler({
      taskStore: environment.taskStore,
      runStore: environment.runStore,
      loop: environment.loop,
      events: environment.events,
      taskIdFactory: () => 'usage-task',
      costEstimator: (usage) => (usage.inputTokens ?? 0) * 0.01 + (usage.outputTokens ?? 0) * 0.02,
    })

    await scheduler.enqueue('aggregate usage')
    const failed = await scheduler.waitFor('usage-task')
    expect(failed.status).toBe('failed')
    expect(failed.resourceUsage).toEqual(
      expect.objectContaining({
        usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12, estimatedCostUsd: 0.14 },
        metrics: expect.objectContaining({
          providerAttempts: 2,
          providerRetries: 0,
          toolCalls: 1,
        }),
      }),
    )

    await expect(scheduler.retry('usage-task')).resolves.toEqual(
      expect.objectContaining({ ok: true }),
    )
    const completed = await scheduler.waitFor('usage-task')
    expect(completed.status).toBe('completed')
    expect(completed.resourceUsage?.usage).toEqual({
      inputTokens: 14,
      outputTokens: 5,
      totalTokens: 19,
      estimatedCostUsd: expect.closeTo(0.24, 10),
    })
    expect(completed.resourceUsage?.metrics).toEqual(
      expect.objectContaining({
        providerAttempts: 3,
        providerRetries: 0,
        toolCalls: 1,
      }),
    )
    expect(completed.runIds).toHaveLength(2)
    const [failedTrace, completedTrace] = await Promise.all(
      completed.runIds.map((runId) => environment.runStore.loadTrace(runId)),
    )
    expect(failedTrace).toEqual(
      expect.objectContaining({
        taskId: 'usage-task',
        runId: completed.runIds[0],
        status: 'failed',
      }),
    )
    expect(completedTrace).toEqual(
      expect.objectContaining({
        taskId: 'usage-task',
        runId: completed.runIds[1],
        status: 'completed',
      }),
    )
    for (const trace of [failedTrace, completedTrace]) {
      expect(trace.events.every((event) => event.taskId === 'usage-task')).toBe(true)
      for (const event of trace.events) {
        expect(event.payload).toEqual(expect.objectContaining({ taskId: 'usage-task' }))
      }
    }
    await scheduler.dispose()
  })

  it('carries task resource budgets across a safe resume', async () => {
    let requests = 0
    let notifySecondRequest!: () => void
    const secondRequestStarted = new Promise<void>((resolve) => {
      notifySecondRequest = resolve
    })
    const provider: Provider = {
      async request(_request, options) {
        requests++
        if (requests === 1) {
          return {
            type: 'tool-calls',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'one' } }],
          }
        }
        if (requests === 2) {
          notifySecondRequest()
          await new Promise<void>((resolve) => {
            options?.signal?.addEventListener('abort', () => resolve(), { once: true })
          })
        }
        return { type: 'final', content: 'should not be requested' }
      },
    }
    const echo: ToolDefinition = {
      name: 'echo',
      description: 'Echo.',
      parameters: { type: 'object', properties: {} },
      execute() {
        return { content: 'ok' }
      },
    }
    const environment = await createEnvironment({ provider, tool: echo })
    const scheduler = createTaskScheduler({
      taskStore: environment.taskStore,
      runStore: environment.runStore,
      loop: environment.loop,
      events: environment.events,
      maxProviderRequests: 2,
      taskIdFactory: () => 'budget-task',
    })

    await scheduler.enqueue('budget')
    await secondRequestStarted
    await scheduler.stop('budget-task')
    await scheduler.resume('budget-task')
    const task = await scheduler.waitFor('budget-task')

    expect(task.status).toBe('failed')
    expect(task.runIds).toEqual(['budget-task-run-1', 'budget-task-run-2'])
    expect(requests).toBe(2)
    await scheduler.dispose()
  })
})

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`operation timed out after ${timeoutMs}ms`)), timeoutMs)
    }),
  ])
}
