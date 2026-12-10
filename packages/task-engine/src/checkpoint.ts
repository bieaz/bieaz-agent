import type { TaskCheckpoint } from './types.js'

export function isTaskCheckpoint(value: unknown): value is TaskCheckpoint {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.taskId === 'string' &&
    candidate.taskId.length > 0 &&
    typeof candidate.runId === 'string' &&
    candidate.runId.length > 0 &&
    typeof candidate.sessionId === 'string' &&
    candidate.sessionId.length > 0 &&
    isCheckpointReason(candidate.reason) &&
    typeof candidate.createdAt === 'string' &&
    !Number.isNaN(Date.parse(candidate.createdAt)) &&
    Array.isArray(candidate.sessionRecords) &&
    Array.isArray(candidate.events) &&
    isNonNegativeInteger(candidate.steps) &&
    isNonNegativeInteger(candidate.providerRequests) &&
    isNonNegativeInteger(candidate.toolCalls) &&
    typeof candidate.resumeUnsafe === 'boolean'
  )
}

function isCheckpointReason(value: unknown): boolean {
  return value === 'initial-input' || value === 'tool-batch' || value === 'before-provider-request'
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}
