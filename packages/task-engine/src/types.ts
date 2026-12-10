import type {
  AgentCheckpointReason,
  AgentRunResult,
  AgentRunOptions,
  AgentEventMap,
  RunCancelReason,
  RunEventRecord,
  RunMetrics,
  RunUsage,
  SessionRecord,
} from '@crawler-agent/core/index.js'
import type { EventDispatcher } from '@crawler-agent/runtime/index.js'
import type { RunStore } from '@crawler-agent/run-store/index.js'

export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type TaskFailureReason = 'run-failed' | 'max-steps-reached' | 'interrupted'

export interface TaskResourceUsage {
  readonly steps: number
  readonly providerRequests: number
  readonly toolCalls: number
  readonly runTimeMs: number
  readonly usage?: RunUsage
  readonly metrics?: RunMetrics
}

interface TaskRecordBase {
  readonly taskId: string
  readonly input: string
  readonly status: TaskStatus
  readonly runIds: readonly string[]
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly resourceUsage?: TaskResourceUsage
}

export type TaskRecord =
  | (TaskRecordBase & {
      readonly status: 'queued'
      readonly currentRunId?: never
      readonly failureReason?: never
      readonly cancelReason?: never
    })
  | (TaskRecordBase & {
      readonly status: 'running'
      readonly currentRunId: string
      readonly failureReason?: never
      readonly cancelReason?: never
    })
  | (TaskRecordBase & {
      readonly status: 'completed'
      readonly currentRunId: string
      readonly failureReason?: never
      readonly cancelReason?: never
    })
  | (TaskRecordBase & {
      readonly status: 'failed'
      readonly currentRunId: string
      readonly failureReason: TaskFailureReason
      readonly cancelReason?: never
    })
  | (TaskRecordBase & {
      readonly status: 'cancelled'
      readonly currentRunId?: string
      readonly failureReason?: never
      readonly cancelReason: RunCancelReason
    })

export interface CreateTaskInput {
  readonly taskId: string
  readonly input: string
}

export interface TaskEventRecord {
  readonly seq: number
  readonly at: string
  readonly taskId: string
  readonly type: string
  readonly payload: unknown
}

export interface TaskEventInput {
  readonly type: string
  readonly payload: unknown
}

export interface TaskRecordUpdate {
  readonly status?: TaskStatus
  readonly runIds?: readonly string[]
  readonly currentRunId?: string | null
  readonly failureReason?: TaskFailureReason | null
  readonly cancelReason?: RunCancelReason | null
  readonly resourceUsage?: TaskResourceUsage | null
}

export interface TaskCheckpoint {
  readonly taskId: string
  readonly runId: string
  readonly sessionId: string
  readonly reason: AgentCheckpointReason
  readonly createdAt: string
  readonly sessionRecords: readonly SessionRecord[]
  readonly events: readonly RunEventRecord[]
  readonly steps: number
  readonly providerRequests: number
  readonly toolCalls: number
  readonly resumeUnsafe: boolean
}

export interface TaskStore {
  create(input: CreateTaskInput): Promise<TaskRecord>
  loadTask(taskId: string): Promise<TaskRecord>
  listTasks(): Promise<readonly TaskRecord[]>
  update(
    taskId: string,
    expectedVersion: number,
    update: TaskRecordUpdate,
    event: TaskEventInput,
  ): Promise<TaskRecord>
  listEvents(taskId: string): Promise<readonly TaskEventRecord[]>
  saveCheckpoint(taskId: string, checkpoint: TaskCheckpoint): Promise<void>
  loadCheckpoint(taskId: string): Promise<TaskCheckpoint | undefined>
}

export interface TaskManagerOptions {
  readonly store: TaskStore
  readonly idFactory?: () => string
}

export interface TaskManager {
  createTask(input: string): Promise<TaskRecord>
  getTask(taskId: string): Promise<TaskRecord>
  listTasks(): Promise<readonly TaskRecord[]>
  beginRun(taskId: string, runId: string): Promise<TaskRecord>
  recordRunResult(
    taskId: string,
    result: AgentRunResult,
    details?: { readonly resourceUsage?: TaskResourceUsage },
  ): Promise<TaskRecord>
  retryTask(taskId: string): Promise<TaskRecord>
  cancelTask(taskId: string, reason?: RunCancelReason): Promise<TaskRecord>
}

export interface TaskSchedulerOptions {
  readonly taskStore: TaskStore
  readonly runStore: RunStore
  readonly loop: import('@crawler-agent/core/index.js').AgentLoop
  readonly events: EventDispatcher<AgentEventMap>
  readonly maxConcurrentRuns?: number
  readonly maxQueueLength?: number
  readonly maxRunTimeMs?: number
  readonly maxSteps?: number
  readonly maxProviderRequests?: number
  readonly maxToolCalls?: number
  readonly cancellationCleanupGraceMs?: number
  readonly providerRetry?: AgentRunOptions['providerRetry']
  readonly costEstimator?: AgentRunOptions['costEstimator']
  readonly taskIdFactory?: () => string
  readonly runIdFactory?: (task: TaskRecord) => string
  readonly sessionIdFactory?: () => string
  readonly now?: () => Date
}

export type TaskSchedulerResult =
  | { readonly ok: true; readonly task: TaskRecord }
  | { readonly ok: false; readonly code: 'queue-full' | 'resume-unsafe' }

export interface TaskScheduler {
  enqueue(input: string): Promise<TaskSchedulerResult>
  stop(taskId: string, reason?: RunCancelReason): Promise<TaskSchedulerResult>
  retry(taskId: string): Promise<TaskSchedulerResult>
  resume(taskId: string): Promise<TaskSchedulerResult>
  waitFor(taskId: string): Promise<TaskRecord>
  reconcile(): Promise<readonly TaskRecord[]>
  waitForIdle(): Promise<void>
  dispose(): Promise<void>
}
