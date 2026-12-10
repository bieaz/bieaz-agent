import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isTaskCheckpoint } from './checkpoint.js'
import { TaskStoreError } from './errors.js'
import type { RunMetrics, RunUsage } from '@crawler-agent/core/index.js'
import type {
  TaskEventRecord,
  TaskFailureReason,
  TaskRecord,
  TaskRecordUpdate,
  TaskResourceUsage,
  TaskStatus,
  TaskStore,
} from './types.js'

export interface JsonTaskStoreOptions {
  readonly rootDir: string
  readonly now?: () => Date
}

const taskFileName = 'task.json'
const eventsFileName = 'task-events.jsonl'
const checkpointFileName = 'checkpoint.json'
const taskIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function createJsonTaskStore(options: JsonTaskStoreOptions): TaskStore {
  const now = options.now ?? (() => new Date())
  const queues = new Map<string, Promise<void>>()

  const store: TaskStore = {
    async create(input) {
      assertValidTaskId(input.taskId)
      if (input.input.trim().length === 0) {
        throw new TaskStoreError('invalid-record', 'task input must not be empty')
      }

      const taskDirectory = taskDirectoryPath(options.rootDir, input.taskId)
      let createdDirectory = false
      try {
        await mkdir(options.rootDir, { recursive: true })
        await mkdir(taskDirectory)
        createdDirectory = true
        const at = now().toISOString()
        const task: TaskRecord = {
          taskId: input.taskId,
          input: input.input,
          status: 'queued',
          runIds: [],
          createdAt: at,
          updatedAt: at,
          version: 1,
        }
        await writeTaskAtomically(taskDirectory, task)
        await appendEvent(taskDirectory, {
          seq: 1,
          at,
          taskId: input.taskId,
          type: 'task.created',
          payload: { input: input.input },
        })
        return task
      } catch (cause) {
        if (createdDirectory) {
          await rm(taskDirectory, { recursive: true, force: true }).catch(() => undefined)
        }
        if (cause instanceof TaskStoreError) {
          throw cause
        }
        if (isAlreadyExists(cause)) {
          throw new TaskStoreError('duplicate-task', `task already exists: ${input.taskId}`, {
            cause,
          })
        }
        throw new TaskStoreError('write-failed', `failed to create task ${input.taskId}`, {
          cause,
        })
      }
    },

    async loadTask(taskId) {
      assertValidTaskId(taskId)
      return loadTaskUnlocked(options.rootDir, taskId)
    },

    async listTasks() {
      let entries
      try {
        entries = await readdir(options.rootDir, { withFileTypes: true })
      } catch (cause) {
        if (isFileNotFound(cause)) {
          return []
        }
        throw new TaskStoreError('invalid-record', 'failed to list tasks', { cause })
      }

      const tasks: TaskRecord[] = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !taskIdPattern.test(entry.name)) {
          continue
        }
        tasks.push(await loadTaskUnlocked(options.rootDir, entry.name))
      }
      return tasks.sort((left, right) => {
        const createdAt = left.createdAt.localeCompare(right.createdAt)
        return createdAt === 0 ? left.taskId.localeCompare(right.taskId) : createdAt
      })
    },

    async update(taskId, expectedVersion, update, event) {
      assertValidTaskId(taskId)
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
        throw new TaskStoreError('invalid-record', 'expected task version must be positive')
      }
      if (event.type.trim().length === 0) {
        throw new TaskStoreError('invalid-record', 'task event type must not be empty')
      }

      return withTaskLock(queues, taskId, async () => {
        const taskDirectory = taskDirectoryPath(options.rootDir, taskId)
        const current = await loadTaskUnlocked(options.rootDir, taskId)
        if (current.version !== expectedVersion) {
          throw new TaskStoreError(
            'version-conflict',
            `task ${taskId} expected version ${expectedVersion}, found ${current.version}`,
          )
        }

        const updatedAt = now().toISOString()
        const next = applyTaskUpdate(current, update, updatedAt)
        await writeTaskAtomically(taskDirectory, next)
        const events = await loadEventsUnlocked(taskDirectory, taskId)
        await appendEvent(taskDirectory, {
          seq: events.length + 1,
          at: updatedAt,
          taskId,
          type: event.type,
          payload: event.payload,
        })
        return next
      })
    },

    async listEvents(taskId) {
      assertValidTaskId(taskId)
      return loadEventsUnlocked(taskDirectoryPath(options.rootDir, taskId), taskId)
    },

    async saveCheckpoint(taskId, checkpoint) {
      assertValidTaskId(taskId)
      if (!isTaskCheckpoint(checkpoint) || checkpoint.taskId !== taskId) {
        throw new TaskStoreError('invalid-record', `checkpoint for task ${taskId} is invalid`)
      }
      await loadTaskUnlocked(options.rootDir, taskId)
      const taskDirectory = taskDirectoryPath(options.rootDir, taskId)
      const destination = join(taskDirectory, checkpointFileName)
      const temporary = `${destination}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, `${JSON.stringify(checkpoint, null, 2)}\n`, 'utf8')
        await rename(temporary, destination)
      } catch (cause) {
        await rm(temporary, { force: true }).catch(() => undefined)
        throw new TaskStoreError('write-failed', `failed to write checkpoint for task ${taskId}`, {
          cause,
        })
      }
    },

    async loadCheckpoint(taskId) {
      assertValidTaskId(taskId)
      const path = join(taskDirectoryPath(options.rootDir, taskId), checkpointFileName)
      let text: string
      try {
        text = await readFile(path, 'utf8')
      } catch (cause) {
        if (isFileNotFound(cause)) {
          return undefined
        }
        throw new TaskStoreError('invalid-record', `failed to read checkpoint for task ${taskId}`, {
          cause,
        })
      }
      let value: unknown
      try {
        value = JSON.parse(text)
      } catch (cause) {
        throw new TaskStoreError(
          'invalid-record',
          `checkpoint for task ${taskId} is invalid JSON`,
          {
            cause,
          },
        )
      }
      if (!isTaskCheckpoint(value) || value.taskId !== taskId) {
        throw new TaskStoreError('invalid-record', `checkpoint for task ${taskId} is invalid`)
      }
      return value
    },
  }

  return store
}

function applyTaskUpdate(
  current: TaskRecord,
  update: TaskRecordUpdate,
  updatedAt: string,
): TaskRecord {
  const currentRunId =
    update.currentRunId === null ? undefined : (update.currentRunId ?? current.currentRunId)
  const failureReason =
    update.failureReason === null ? undefined : (update.failureReason ?? current.failureReason)
  const cancelReason =
    update.cancelReason === null ? undefined : (update.cancelReason ?? current.cancelReason)
  const resourceUsage =
    update.resourceUsage === null ? undefined : (update.resourceUsage ?? current.resourceUsage)
  const candidate = {
    taskId: current.taskId,
    input: current.input,
    status: update.status ?? current.status,
    runIds: update.runIds ?? current.runIds,
    createdAt: current.createdAt,
    updatedAt,
    version: current.version + 1,
    ...(currentRunId === undefined ? {} : { currentRunId }),
    ...(failureReason === undefined ? {} : { failureReason }),
    ...(cancelReason === undefined ? {} : { cancelReason }),
    ...(resourceUsage === undefined ? {} : { resourceUsage }),
  }
  if (!isTaskRecord(candidate)) {
    throw new TaskStoreError('invalid-record', 'task update produced an invalid record')
  }
  return candidate
}

async function loadTaskUnlocked(rootDir: string, taskId: string): Promise<TaskRecord> {
  const path = join(taskDirectoryPath(rootDir, taskId), taskFileName)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (cause) {
    if (isFileNotFound(cause)) {
      throw new TaskStoreError('task-not-found', `task not found: ${taskId}`, { cause })
    }
    throw new TaskStoreError('invalid-record', `failed to read task ${taskId}`, { cause })
  }

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (cause) {
    throw new TaskStoreError('invalid-record', `task ${taskId} contains invalid JSON`, { cause })
  }
  if (!isTaskRecord(value) || value.taskId !== taskId) {
    throw new TaskStoreError('invalid-record', `task ${taskId} has an invalid record`)
  }
  return value
}

async function loadEventsUnlocked(
  taskDirectory: string,
  taskId: string,
): Promise<readonly TaskEventRecord[]> {
  let text: string
  try {
    text = await readFile(join(taskDirectory, eventsFileName), 'utf8')
  } catch (cause) {
    if (isFileNotFound(cause)) {
      throw new TaskStoreError('task-not-found', `task not found: ${taskId}`, { cause })
    }
    throw new TaskStoreError('invalid-record', `failed to read task events ${taskId}`, { cause })
  }
  if (text.length === 0) {
    throw new TaskStoreError('invalid-record', `task ${taskId} has no events`)
  }

  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  const events: TaskEventRecord[] = []
  for (const [index, line] of lines.entries()) {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch (cause) {
      throw new TaskStoreError('invalid-record', `task ${taskId} has malformed event JSON`, {
        cause,
      })
    }
    if (!isTaskEventRecord(value) || value.taskId !== taskId || value.seq !== index + 1) {
      throw new TaskStoreError('invalid-record', `task ${taskId} has an invalid event record`)
    }
    events.push(value)
  }
  return events
}

async function writeTaskAtomically(taskDirectory: string, task: TaskRecord): Promise<void> {
  const destination = join(taskDirectory, taskFileName)
  const temporary = `${destination}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(task, null, 2)}\n`, 'utf8')
    await rename(temporary, destination)
  } catch (cause) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw new TaskStoreError('write-failed', `failed to write task ${task.taskId}`, { cause })
  }
}

async function appendEvent(taskDirectory: string, event: TaskEventRecord): Promise<void> {
  try {
    await appendFile(join(taskDirectory, eventsFileName), `${JSON.stringify(event)}\n`, 'utf8')
  } catch (cause) {
    throw new TaskStoreError('write-failed', `failed to append event for task ${event.taskId}`, {
      cause,
    })
  }
}

function taskDirectoryPath(rootDir: string, taskId: string): string {
  return join(rootDir, taskId)
}

function assertValidTaskId(taskId: string): void {
  if (taskId === '.' || taskId === '..' || !taskIdPattern.test(taskId) || taskId.length > 128) {
    throw new TaskStoreError('invalid-task-id', `invalid task id: ${taskId}`)
  }
}

function isTaskRecord(value: unknown): value is TaskRecord {
  if (!isObject(value)) {
    return false
  }
  if (
    typeof value.taskId !== 'string' ||
    !taskIdPattern.test(value.taskId) ||
    typeof value.input !== 'string' ||
    value.input.trim().length === 0 ||
    !isTaskStatus(value.status) ||
    !Array.isArray(value.runIds) ||
    value.runIds.some((runId) => typeof runId !== 'string' || runId.length === 0) ||
    typeof value.createdAt !== 'string' ||
    Number.isNaN(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' ||
    Number.isNaN(Date.parse(value.updatedAt)) ||
    typeof value.version !== 'number' ||
    !Number.isInteger(value.version) ||
    value.version < 1 ||
    (value.resourceUsage !== undefined && !isTaskResourceUsage(value.resourceUsage))
  ) {
    return false
  }

  if (value.status === 'queued') {
    return value.currentRunId === undefined && value.failureReason === undefined
  }
  if (value.status === 'running' || value.status === 'completed' || value.status === 'failed') {
    if (typeof value.currentRunId !== 'string' || value.currentRunId.length === 0) {
      return false
    }
    if (value.status === 'failed') {
      return isTaskFailureReason(value.failureReason)
    }
    return value.failureReason === undefined
  }
  return (
    (value.currentRunId === undefined || typeof value.currentRunId === 'string') &&
    isRunCancelReason(value.cancelReason)
  )
}

function isTaskResourceUsage(value: unknown): value is TaskResourceUsage {
  return (
    isObject(value) &&
    isNonNegativeInteger(value.steps) &&
    isNonNegativeInteger(value.providerRequests) &&
    isNonNegativeInteger(value.toolCalls) &&
    isNonNegativeFiniteNumber(value.runTimeMs) &&
    (value.usage === undefined || isRunUsage(value.usage)) &&
    (value.metrics === undefined || isRunMetrics(value.metrics))
  )
}

function isRunUsage(value: unknown): value is RunUsage {
  return (
    isObject(value) &&
    (value.inputTokens === undefined || isNonNegativeInteger(value.inputTokens)) &&
    (value.outputTokens === undefined || isNonNegativeInteger(value.outputTokens)) &&
    (value.totalTokens === undefined || isNonNegativeInteger(value.totalTokens)) &&
    (value.estimatedCostUsd === undefined || isNonNegativeFiniteNumber(value.estimatedCostUsd))
  )
}

function isRunMetrics(value: unknown): value is RunMetrics {
  return (
    isObject(value) &&
    isNonNegativeFiniteNumber(value.durationMs) &&
    isNonNegativeFiniteNumber(value.providerDurationMs) &&
    isNonNegativeInteger(value.providerAttempts) &&
    isNonNegativeInteger(value.providerRetries) &&
    isNonNegativeInteger(value.toolCalls) &&
    isNonNegativeFiniteNumber(value.toolDurationMs)
  )
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isTaskEventRecord(value: unknown): value is TaskEventRecord {
  return (
    isObject(value) &&
    typeof value.seq === 'number' &&
    Number.isInteger(value.seq) &&
    value.seq > 0 &&
    typeof value.at === 'string' &&
    !Number.isNaN(Date.parse(value.at)) &&
    typeof value.taskId === 'string' &&
    typeof value.type === 'string' &&
    value.type.length > 0 &&
    'payload' in value
  )
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return (
    value === 'queued' ||
    value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  )
}

function isTaskFailureReason(value: unknown): value is TaskFailureReason {
  return value === 'run-failed' || value === 'max-steps-reached' || value === 'interrupted'
}

function isRunCancelReason(value: unknown): boolean {
  return value === 'user' || value === 'timeout' || value === 'shutdown' || value === 'unknown'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFileNotFound(cause: unknown): boolean {
  return isObject(cause) && cause.code === 'ENOENT'
}

function isAlreadyExists(cause: unknown): boolean {
  return isObject(cause) && cause.code === 'EEXIST'
}

async function withTaskLock<T>(
  queues: Map<string, Promise<void>>,
  taskId: string,
  action: () => Promise<T>,
): Promise<T> {
  const previous = queues.get(taskId) ?? Promise.resolve()
  const result = previous.then(action, action)
  const tail = result.then(
    () => undefined,
    () => undefined,
  )
  queues.set(taskId, tail)
  try {
    return await result
  } finally {
    if (queues.get(taskId) === tail) {
      queues.delete(taskId)
    }
  }
}
