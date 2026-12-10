export type TaskStoreErrorCode =
  | 'invalid-task-id'
  | 'duplicate-task'
  | 'task-not-found'
  | 'invalid-record'
  | 'invalid-transition'
  | 'version-conflict'
  | 'write-failed'

export interface TaskStoreErrorOptions {
  readonly cause?: unknown
}

export class TaskStoreError extends Error {
  readonly code: TaskStoreErrorCode

  constructor(code: TaskStoreErrorCode, message: string, options: TaskStoreErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'TaskStoreError'
    this.code = code
  }
}
