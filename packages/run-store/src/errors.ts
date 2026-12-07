export type RunStoreErrorCode =
  'invalid-run-id' | 'run-not-found' | 'invalid-record' | 'inconsistent-run' | 'write-failed'

export interface RunStoreErrorOptions {
  readonly cause?: unknown
}

export class RunStoreError extends Error {
  readonly code: RunStoreErrorCode

  constructor(code: RunStoreErrorCode, message: string, options: RunStoreErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'RunStoreError'
    this.code = code
  }
}
