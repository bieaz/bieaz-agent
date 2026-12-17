import { randomUUID } from 'node:crypto'
import { createSession, restoreSession } from '@crawler-agent/core/index.js'
import type {
  AgentRunOptions,
  AgentRunResult,
  RunMetrics,
  RunUsage,
} from '@crawler-agent/core/index.js'
import { createTaskManager } from './manager.js'
import { TaskStoreError } from './errors.js'
import type {
  TaskCheckpoint,
  TaskRecord,
  TaskResourceUsage,
  TaskScheduler,
  TaskSchedulerOptions,
  TaskSchedulerResult,
} from './types.js'

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

interface Job {
  readonly taskId: string
  readonly input: string
  readonly checkpoint?: TaskCheckpoint
  readonly completion: Deferred<TaskRecord>
  started: boolean
  runId?: string
  controller?: AbortController
  lastCheckpoint?: TaskCheckpoint
  resumeUnsafe: boolean
}

interface ActiveJob {
  readonly job: Job
  readonly controller: AbortController
}

const emptyUsage: TaskResourceUsage = {
  steps: 0,
  providerRequests: 0,
  toolCalls: 0,
  runTimeMs: 0,
}

export function createTaskScheduler(options: TaskSchedulerOptions): TaskScheduler {
  const manager = createTaskManager({ store: options.taskStore })
  const maxConcurrentRuns = positiveInteger(options.maxConcurrentRuns, 1)
  const maxQueueLength = nonNegativeInteger(options.maxQueueLength, 100)
  const now = options.now ?? (() => new Date())
  const runIdFactory = options.runIdFactory ?? defaultRunId
  const sessionIdFactory = options.sessionIdFactory ?? randomUUID
  const queue: Job[] = []
  const jobs = new Map<string, Job>()
  const active = new Map<string, ActiveJob>()
  const activeTools = new Map<string, Set<string>>()
  const idleWaiters = new Set<() => void>()
  let disposed = false

  const unsubscribeToolCalled = options.events.on('tool.called', (event) => {
    const calls = activeTools.get(event.runId) ?? new Set<string>()
    calls.add(event.callId)
    activeTools.set(event.runId, calls)
  })
  const unsubscribeToolCompleted = options.events.on('tool.completed', (event) => {
    activeTools.get(event.runId)?.delete(event.callId)
  })
  const unsubscribeToolFailed = options.events.on('tool.failed', (event) => {
    activeTools.get(event.runId)?.delete(event.callId)
  })
  const unsubscribeToolCancelled = options.events.on('tool.cancelled', (event) => {
    activeTools.get(event.runId)?.delete(event.callId)
  })
  const unsubscribeToolSkipped = options.events.on('tool.skipped', (event) => {
    activeTools.get(event.runId)?.delete(event.callId)
  })

  function notifyIdle(): void {
    if (queue.length > 0 || active.size > 0) {
      return
    }
    for (const resolve of idleWaiters) {
      resolve()
    }
    idleWaiters.clear()
  }

  function pump(): void {
    if (disposed) {
      return
    }
    while (active.size < maxConcurrentRuns && queue.length > 0) {
      const job = queue.shift()
      if (job === undefined) {
        break
      }
      start(job)
    }
    notifyIdle()
  }

  function start(job: Job): void {
    const controller = new AbortController()
    job.started = true
    job.controller = controller
    active.set(job.taskId, { job, controller })

    void execute(job, controller)
      .then((task) => job.completion.resolve(task))
      .catch((error: unknown) => job.completion.reject(error))
      .finally(() => {
        job.started = false
        active.delete(job.taskId)
        activeTools.delete(job.runId ?? '')
        pump()
      })
  }

  async function execute(job: Job, controller: AbortController): Promise<TaskRecord> {
    const task = await options.taskStore.loadTask(job.taskId)
    if (task.status !== 'queued') {
      throw invalidTransition(task, `cannot execute a ${task.status} task`)
    }

    const runId = runIdFactory(task)
    job.runId = runId
    const sessionId = sessionIdFactory()
    const session =
      job.checkpoint === undefined
        ? createSession(sessionId)
        : restoreSession(sessionId, job.checkpoint.sessionRecords)
    const running = await manager.beginRun(job.taskId, runId)
    const writer = await options.runStore.beginRun({
      taskId: job.taskId,
      runId,
      sessionId,
      session,
    })
    const baseline = running.resourceUsage ?? emptyUsage
    const startedAt = now().getTime()
    const checkpoint: AgentRunOptions['checkpoint'] = async (value) => {
      const saved: TaskCheckpoint = {
        taskId: job.taskId,
        runId,
        sessionId,
        reason: value.reason,
        createdAt: now().toISOString(),
        sessionRecords: [...value.sessionRecords],
        events: [...value.events],
        steps: value.steps,
        providerRequests: value.providerRequests,
        toolCalls: value.toolCalls,
        resumeUnsafe: job.resumeUnsafe,
      }
      job.lastCheckpoint = saved
      await options.taskStore.saveCheckpoint(job.taskId, saved)
    }

    try {
      const result = await options.loop.run(session, job.input, {
        taskId: job.taskId,
        runId,
        signal: controller.signal,
        inputMode: job.checkpoint === undefined ? 'append' : 'existing',
        ...schedulerRunOptions(options, baseline),
        checkpoint,
      })
      await writer.commit(result)

      const usage = addUsage(baseline, runUsage(result, Math.max(0, now().getTime() - startedAt)))
      if (result.status === 'cancelled') {
        const cancelledDuringTool =
          job.resumeUnsafe ||
          result.events?.some((event) => event.type === 'tool.cancelled') === true
        if (cancelledDuringTool && job.lastCheckpoint !== undefined) {
          const unsafeCheckpoint = { ...job.lastCheckpoint, resumeUnsafe: true }
          job.lastCheckpoint = unsafeCheckpoint
          await options.taskStore.saveCheckpoint(job.taskId, unsafeCheckpoint)
        }
      }
      return await manager.recordRunResult(job.taskId, result, { resourceUsage: usage })
    } catch (error) {
      const current = await options.taskStore.loadTask(job.taskId).catch(() => undefined)
      if (current?.status === 'running' && current.currentRunId === runId) {
        return options.taskStore.update(
          job.taskId,
          current.version,
          {
            status: 'failed',
            failureReason: 'interrupted',
            cancelReason: null,
            resourceUsage: addUsage(
              baseline,
              runUsageFromEvents([], Math.max(0, now().getTime() - startedAt)),
            ),
          },
          { type: 'task.failed', payload: { runId, failureReason: 'interrupted' } },
        )
      }
      throw error
    }
  }

  function queueExisting(task: TaskRecord, checkpoint?: TaskCheckpoint): TaskSchedulerResult {
    const job = createJob(task, checkpoint)
    jobs.set(task.taskId, job)
    queue.push(job)
    pump()
    return { ok: true, task }
  }

  function createJob(task: TaskRecord, checkpoint?: TaskCheckpoint): Job {
    let resolve!: (value: TaskRecord) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<TaskRecord>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise
      reject = rejectPromise
    })
    return {
      taskId: task.taskId,
      input: task.input,
      ...(checkpoint === undefined ? {} : { checkpoint }),
      completion: { promise, resolve, reject },
      started: false,
      resumeUnsafe: false,
    }
  }

  function queueHasCapacity(): boolean {
    return queue.length < maxQueueLength
  }

  const scheduler: TaskScheduler = {
    async enqueue(input) {
      if (disposed) {
        throw new Error('task scheduler is disposed')
      }
      if (!queueHasCapacity()) {
        return { ok: false, code: 'queue-full' }
      }
      const task = await options.taskStore.create({
        taskId: (options.taskIdFactory ?? randomUUID)(),
        input,
      })
      return queueExisting(task)
    },

    async stop(taskId, reason = 'user') {
      const activeJob = active.get(taskId)
      if (activeJob !== undefined) {
        if (activeTools.get(activeJob.job.runId ?? '')?.size) {
          activeJob.job.resumeUnsafe = true
        }
        activeJob.controller.abort(reason)
        await waitForStop(activeJob.job, options.cancellationCleanupGraceMs)
        return { ok: true, task: await options.taskStore.loadTask(taskId) }
      }

      const queuedIndex = queue.findIndex((job) => job.taskId === taskId)
      if (queuedIndex >= 0) {
        const [job] = queue.splice(queuedIndex, 1)
        const cancelled = await manager.cancelTask(taskId, reason)
        job?.completion.resolve(cancelled)
        pump()
        return { ok: true, task: cancelled }
      }

      const task = await options.taskStore.loadTask(taskId)
      if (task.status === 'queued') {
        return { ok: true, task: await manager.cancelTask(taskId, reason) }
      }
      throw invalidTransition(task, `cannot stop a ${task.status} task`)
    },

    async retry(taskId) {
      if (!queueHasCapacity()) {
        return { ok: false, code: 'queue-full' }
      }
      const task = await manager.retryTask(taskId)
      return queueExisting(task)
    },

    async resume(taskId) {
      const task = await options.taskStore.loadTask(taskId)
      if (task.status !== 'cancelled') {
        throw invalidTransition(task, `cannot resume a ${task.status} task`)
      }
      const checkpoint = await options.taskStore.loadCheckpoint(taskId)
      if (checkpoint === undefined || checkpoint.resumeUnsafe) {
        return { ok: false, code: 'resume-unsafe' }
      }
      if (!queueHasCapacity()) {
        return { ok: false, code: 'queue-full' }
      }
      const queued = await options.taskStore.update(
        taskId,
        task.version,
        {
          status: 'queued',
          currentRunId: null,
          failureReason: null,
          cancelReason: null,
        },
        { type: 'task.resume-requested', payload: { checkpointRunId: checkpoint.runId } },
      )
      return queueExisting(queued, checkpoint)
    },

    async waitFor(taskId) {
      const job = jobs.get(taskId)
      if (job !== undefined) {
        return job.completion.promise
      }
      return options.taskStore.loadTask(taskId)
    },

    async reconcile() {
      const tasks = await options.taskStore.listTasks()
      const reconciled: TaskRecord[] = []
      for (const task of tasks) {
        if (task.status !== 'running' || active.has(task.taskId)) {
          continue
        }
        reconciled.push(
          await options.taskStore.update(
            task.taskId,
            task.version,
            {
              status: 'failed',
              failureReason: 'interrupted',
              cancelReason: null,
            },
            {
              type: 'task.failed',
              payload: {
                runId: task.currentRunId,
                failureReason: 'interrupted',
                reason: 'orphaned-running-task',
              },
            },
          ),
        )
      }
      return reconciled
    },

    async waitForIdle() {
      if (queue.length === 0 && active.size === 0) {
        return
      }
      await new Promise<void>((resolve) => idleWaiters.add(resolve))
    },

    async dispose() {
      if (disposed) {
        return
      }
      disposed = true
      const queuedJobs = queue.splice(0)
      for (const job of queuedJobs) {
        try {
          const cancelled = await manager.cancelTask(job.taskId, 'shutdown')
          job.completion.resolve(cancelled)
        } catch (error) {
          job.completion.reject(error)
        }
      }

      const activeJobs = [...active.values()]
      for (const { job, controller } of activeJobs) {
        if (activeTools.get(job.runId ?? '')?.size) {
          job.resumeUnsafe = true
        }
        controller.abort('shutdown')
      }
      await Promise.allSettled(
        activeJobs.map(({ job }) => waitForStop(job, options.cancellationCleanupGraceMs)),
      )
      unsubscribeToolCalled()
      unsubscribeToolCompleted()
      unsubscribeToolFailed()
      unsubscribeToolCancelled()
      unsubscribeToolSkipped()
      notifyIdle()
    },
  }

  return scheduler
}

function schedulerRunOptions(
  options: TaskSchedulerOptions,
  baseline: TaskResourceUsage,
): Pick<
  AgentRunOptions,
  | 'maxSteps'
  | 'maxProviderRequests'
  | 'maxToolCalls'
  | 'timeoutMs'
  | 'providerRetry'
  | 'costEstimator'
> {
  const remainingRunTime =
    options.maxRunTimeMs === undefined
      ? undefined
      : Math.max(0, options.maxRunTimeMs - baseline.runTimeMs)
  const remainingSteps =
    options.maxSteps === undefined ? undefined : Math.max(0, options.maxSteps - baseline.steps)
  const remainingProviderRequests =
    options.maxProviderRequests === undefined
      ? undefined
      : Math.max(0, options.maxProviderRequests - baseline.providerRequests)
  const remainingToolCalls =
    options.maxToolCalls === undefined
      ? undefined
      : Math.max(0, options.maxToolCalls - baseline.toolCalls)

  return {
    ...(remainingSteps === undefined ? {} : { maxSteps: remainingSteps }),
    ...(remainingProviderRequests === undefined
      ? {}
      : { maxProviderRequests: remainingProviderRequests }),
    ...(remainingToolCalls === undefined ? {} : { maxToolCalls: remainingToolCalls }),
    ...(remainingRunTime === undefined ? {} : { timeoutMs: remainingRunTime }),
    ...(options.providerRetry === undefined ? {} : { providerRetry: options.providerRetry }),
    ...(options.costEstimator === undefined ? {} : { costEstimator: options.costEstimator }),
  }
}

function runUsage(result: AgentRunResult, runTimeMs: number): TaskResourceUsage {
  return {
    steps: result.steps,
    providerRequests:
      result.events?.filter((event) => event.type === 'provider.attempt.started').length ?? 0,
    toolCalls: result.toolCalls?.length ?? 0,
    runTimeMs,
    ...(result.usage === undefined ? {} : { usage: result.usage }),
    ...(result.metrics === undefined ? {} : { metrics: result.metrics }),
  }
}

function runUsageFromEvents(
  events: readonly import('@crawler-agent/core/index.js').RunEventRecord[],
  runTimeMs: number,
): TaskResourceUsage {
  return {
    steps: events.filter((event) => event.type === 'agent.step').length,
    providerRequests: events.filter((event) => event.type === 'provider.attempt.started').length,
    toolCalls: events.filter((event) => event.type === 'tool.called').length,
    runTimeMs,
  }
}

function addUsage(left: TaskResourceUsage, right: TaskResourceUsage): TaskResourceUsage {
  const usage = mergeRunUsage(left.usage, right.usage)
  const metrics = mergeRunMetrics(left.metrics, right.metrics)
  return {
    steps: left.steps + right.steps,
    providerRequests: left.providerRequests + right.providerRequests,
    toolCalls: left.toolCalls + right.toolCalls,
    runTimeMs: left.runTimeMs + right.runTimeMs,
    ...(usage === undefined ? {} : { usage }),
    ...(metrics === undefined ? {} : { metrics }),
  }
}

function mergeRunUsage(
  left: RunUsage | undefined,
  right: RunUsage | undefined,
): RunUsage | undefined {
  if (left === undefined && right === undefined) {
    return undefined
  }
  const inputTokens = addOptionalNumber(left?.inputTokens, right?.inputTokens)
  const outputTokens = addOptionalNumber(left?.outputTokens, right?.outputTokens)
  const totalTokens = addOptionalNumber(left?.totalTokens, right?.totalTokens)
  const estimatedCostUsd = addOptionalNumber(left?.estimatedCostUsd, right?.estimatedCostUsd)
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    ...(estimatedCostUsd === undefined ? {} : { estimatedCostUsd }),
  }
}

function mergeRunMetrics(
  left: RunMetrics | undefined,
  right: RunMetrics | undefined,
): RunMetrics | undefined {
  if (left === undefined && right === undefined) {
    return undefined
  }
  return {
    durationMs: (left?.durationMs ?? 0) + (right?.durationMs ?? 0),
    providerDurationMs: (left?.providerDurationMs ?? 0) + (right?.providerDurationMs ?? 0),
    providerAttempts: (left?.providerAttempts ?? 0) + (right?.providerAttempts ?? 0),
    providerRetries: (left?.providerRetries ?? 0) + (right?.providerRetries ?? 0),
    toolCalls: (left?.toolCalls ?? 0) + (right?.toolCalls ?? 0),
    toolDurationMs: (left?.toolDurationMs ?? 0) + (right?.toolDurationMs ?? 0),
  }
}

function addOptionalNumber(
  current: number | undefined,
  next: number | undefined,
): number | undefined {
  if (current === undefined && next === undefined) {
    return undefined
  }
  return (current ?? 0) + (next ?? 0)
}

async function waitForStop(job: Job, graceMs: number | undefined): Promise<void> {
  if (graceMs === undefined) {
    await job.completion.promise
    return
  }
  await Promise.race([
    job.completion.promise.then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, graceMs))),
  ])
}

function defaultRunId(task: TaskRecord): string {
  return `${task.taskId}-run-${task.runIds.length + 1}`
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
}

function invalidTransition(task: TaskRecord, message: string): TaskStoreError {
  return new TaskStoreError(
    'invalid-transition',
    `task ${task.taskId} (${task.status}): ${message}`,
  )
}
