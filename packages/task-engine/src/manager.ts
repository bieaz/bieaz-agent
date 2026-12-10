import { randomUUID } from 'node:crypto'
import type { AgentRunResult, RunCancelReason } from '@crawler-agent/core/index.js'
import { TaskStoreError } from './errors.js'
import type { TaskFailureReason, TaskManager, TaskManagerOptions, TaskRecord } from './types.js'

export function createTaskManager(options: TaskManagerOptions): TaskManager {
  const idFactory = options.idFactory ?? randomUUID
  const { store } = options

  return {
    async createTask(input) {
      return store.create({ taskId: idFactory(), input })
    },

    async getTask(taskId) {
      return store.loadTask(taskId)
    },

    async listTasks() {
      return store.listTasks()
    },

    async beginRun(taskId, runId) {
      const task = await store.loadTask(taskId)
      if (task.status !== 'queued') {
        throw invalidTransition(task, `cannot start a run from ${task.status}`)
      }
      if (task.runIds.includes(runId)) {
        throw invalidTransition(task, `run id is already linked: ${runId}`)
      }
      return store.update(
        taskId,
        task.version,
        {
          status: 'running',
          runIds: [...task.runIds, runId],
          currentRunId: runId,
          failureReason: null,
          cancelReason: null,
        },
        { type: 'task.started', payload: { runId } },
      )
    },

    async recordRunResult(taskId, result, details) {
      const task = await store.loadTask(taskId)
      if (task.status !== 'running' || task.currentRunId !== result.runId) {
        throw invalidTransition(task, `run ${result.runId} is not the active run`)
      }
      if (result.status === 'completed') {
        return store.update(
          taskId,
          task.version,
          {
            status: 'completed',
            failureReason: null,
            cancelReason: null,
            ...(details?.resourceUsage === undefined
              ? {}
              : { resourceUsage: details.resourceUsage }),
          },
          { type: 'task.completed', payload: { runId: result.runId } },
        )
      }
      if (result.status === 'cancelled') {
        return store.update(
          taskId,
          task.version,
          {
            status: 'cancelled',
            cancelReason: result.cancelReason,
            failureReason: null,
            ...(details?.resourceUsage === undefined
              ? {}
              : { resourceUsage: details.resourceUsage }),
          },
          {
            type: 'task.cancelled',
            payload: { runId: result.runId, cancelReason: result.cancelReason },
          },
        )
      }

      const failureReason: TaskFailureReason =
        result.status === 'max-steps-reached' ? 'max-steps-reached' : 'run-failed'
      return store.update(
        taskId,
        task.version,
        {
          status: 'failed',
          failureReason,
          cancelReason: null,
          ...(details?.resourceUsage === undefined ? {} : { resourceUsage: details.resourceUsage }),
        },
        { type: 'task.failed', payload: { runId: result.runId, failureReason } },
      )
    },

    async retryTask(taskId) {
      const task = await store.loadTask(taskId)
      if (task.status !== 'failed') {
        throw invalidTransition(task, `cannot retry a ${task.status} task`)
      }
      return store.update(
        taskId,
        task.version,
        {
          status: 'queued',
          currentRunId: null,
          failureReason: null,
          cancelReason: null,
        },
        { type: 'task.retry-requested', payload: { previousRunId: task.currentRunId } },
      )
    },

    async cancelTask(taskId, reason = 'user') {
      const task = await store.loadTask(taskId)
      if (task.status !== 'queued' && task.status !== 'running') {
        throw invalidTransition(task, `cannot cancel a ${task.status} task`)
      }
      return store.update(
        taskId,
        task.version,
        {
          status: 'cancelled',
          cancelReason: reason,
          failureReason: null,
        },
        { type: 'task.cancelled', payload: { cancelReason: reason } },
      )
    },
  }
}

function invalidTransition(task: TaskRecord, message: string): TaskStoreError {
  return new TaskStoreError(
    'invalid-transition',
    `task ${task.taskId} (${task.status}): ${message}`,
  )
}

export function taskResultRunId(result: AgentRunResult): string {
  return result.runId
}

export function isCancelledTask(
  task: TaskRecord,
): task is Extract<TaskRecord, { status: 'cancelled' }> {
  return task.status === 'cancelled'
}

export function taskCancellationReason(task: TaskRecord): RunCancelReason | undefined {
  return task.status === 'cancelled' ? task.cancelReason : undefined
}
