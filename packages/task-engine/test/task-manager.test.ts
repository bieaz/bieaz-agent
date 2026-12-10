import { describe, expect, it } from 'vitest'
import type { AgentRunResult } from '@crawler-agent/core/index.js'
import { createJsonTaskStore, createTaskManager, TaskStoreError } from '../src/index.js'

function result(
  runId: string,
  status: 'completed' | 'failed' | 'max-steps-reached' | 'cancelled',
): AgentRunResult {
  const base = {
    runId,
    sessionId: `session-${runId}`,
    startedAt: '2026-12-09T00:00:00.000Z',
    completedAt: '2026-12-09T00:00:01.000Z',
    steps: 1,
    toolCalls: [],
    events: [],
  } as const
  if (status === 'completed') {
    return { ...base, status, answer: 'done' }
  }
  if (status === 'failed') {
    return {
      ...base,
      status,
      error: 'failed',
      errorCode: 'unknown',
      retryable: false,
      attempts: 1,
    }
  }
  if (status === 'cancelled') {
    return { ...base, status, cancelReason: 'user' }
  }
  return { ...base, status }
}

describe('task manager', () => {
  it('creates a queued task and persists it', async () => {
    const rootDir = await temporaryDirectory()
    const store = createJsonTaskStore({
      rootDir,
      now: () => new Date('2026-12-09T00:00:00.000Z'),
    })
    const manager = createTaskManager({ store, idFactory: () => 'task-1' })

    const task = await manager.createTask('crawl example.com')
    const loaded = await store.loadTask('task-1')

    expect(task).toEqual({
      taskId: 'task-1',
      input: 'crawl example.com',
      status: 'queued',
      runIds: [],
      createdAt: '2026-12-09T00:00:00.000Z',
      updatedAt: '2026-12-09T00:00:00.000Z',
      version: 1,
    })
    expect(loaded).toEqual(task)
    expect((await store.listEvents('task-1')).map((event) => event.type)).toEqual(['task.created'])
  })

  it('creates a new run for a retry and keeps old run links immutable', async () => {
    const rootDir = await temporaryDirectory()
    const store = createJsonTaskStore({ rootDir })
    const manager = createTaskManager({ store, idFactory: () => 'task-1' })
    await manager.createTask('retry me')

    const running = await manager.beginRun('task-1', 'run-1')
    expect(running).toEqual(expect.objectContaining({ status: 'running', runIds: ['run-1'] }))

    const failed = await manager.recordRunResult('task-1', result('run-1', 'failed'))
    expect(failed).toEqual(
      expect.objectContaining({
        status: 'failed',
        runIds: ['run-1'],
        currentRunId: 'run-1',
        failureReason: 'run-failed',
      }),
    )

    const retried = await manager.retryTask('task-1')
    expect(retried).toEqual(expect.objectContaining({ status: 'queued', runIds: ['run-1'] }))
    expect(retried).not.toHaveProperty('currentRunId')
    expect(retried).not.toHaveProperty('failureReason')

    const runningAgain = await manager.beginRun('task-1', 'run-2')
    expect(runningAgain.runIds).toEqual(['run-1', 'run-2'])

    const completed = await manager.recordRunResult('task-1', result('run-2', 'completed'))
    expect(completed).toEqual(
      expect.objectContaining({
        status: 'completed',
        runIds: ['run-1', 'run-2'],
        currentRunId: 'run-2',
      }),
    )
  })

  it('maps max-steps to failed and rejects retry for completed tasks', async () => {
    const rootDir = await temporaryDirectory()
    const store = createJsonTaskStore({ rootDir })
    const manager = createTaskManager({ store, idFactory: () => 'task-1' })
    await manager.createTask('max steps')
    await manager.beginRun('task-1', 'run-1')

    const failed = await manager.recordRunResult('task-1', result('run-1', 'max-steps-reached'))
    expect(failed).toEqual(
      expect.objectContaining({ status: 'failed', failureReason: 'max-steps-reached' }),
    )

    await manager.retryTask('task-1')
    await manager.beginRun('task-1', 'run-2')
    await manager.recordRunResult('task-1', result('run-2', 'completed'))

    await expect(manager.retryTask('task-1')).rejects.toMatchObject({
      code: 'invalid-transition',
    })
  })

  it('rejects a stale task version instead of overwriting concurrent state', async () => {
    const rootDir = await temporaryDirectory()
    const store = createJsonTaskStore({ rootDir })
    const manager = createTaskManager({ store, idFactory: () => 'task-1' })
    const task = await manager.createTask('versioned')

    await expect(
      store.update(
        task.taskId,
        task.version - 1,
        { status: 'running' },
        {
          type: 'task.started',
          payload: {},
        },
      ),
    ).rejects.toBeInstanceOf(TaskStoreError)
  })
})

const temporaryDirectories: string[] = []
const { mkdtemp, rm } = await import('node:fs/promises')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-task-engine-'))
  temporaryDirectories.push(directory)
  return directory
}

process.on('exit', () => {
  for (const directory of temporaryDirectories) {
    void rm(directory, { recursive: true, force: true })
  }
})
