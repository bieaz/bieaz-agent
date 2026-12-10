import { describe, expect, it } from 'vitest'
import { createJsonTaskStore } from '../src/index.js'
import type { TaskResourceUsage } from '../src/index.js'

describe('json task store', () => {
  it('lists persisted task records in creation order', async () => {
    let id = 0
    const store = createJsonTaskStore({ rootDir: await temporaryDirectory() })
    await store.create({ taskId: 'task-a', input: 'a' })
    await store.create({ taskId: 'task-b', input: 'b' })

    const tasks = await store.listTasks()
    expect(tasks.map((task) => task.taskId)).toEqual(['task-a', 'task-b'])
    expect(tasks.map((task) => task.status)).toEqual(['queued', 'queued'])
    expect(id).toBe(0)
  })

  it('persists nested usage and metrics in task resource usage', async () => {
    const store = createJsonTaskStore({ rootDir: await temporaryDirectory() })
    const task = await store.create({ taskId: 'task-metrics', input: 'metrics' })
    const resourceUsage = {
      steps: 1,
      providerRequests: 1,
      toolCalls: 0,
      runTimeMs: 25,
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5, estimatedCostUsd: 0.1 },
      metrics: {
        durationMs: 20,
        providerDurationMs: 15,
        providerAttempts: 1,
        providerRetries: 0,
        toolCalls: 0,
        toolDurationMs: 0,
      },
    } satisfies TaskResourceUsage

    const updated = await store.update(
      task.taskId,
      task.version,
      { resourceUsage },
      { type: 'task.resource-usage', payload: resourceUsage },
    )

    expect(updated.resourceUsage).toEqual(resourceUsage)
    expect((await store.loadTask(task.taskId)).resourceUsage).toEqual(resourceUsage)
  })

  it('rejects malformed nested task usage', async () => {
    const store = createJsonTaskStore({ rootDir: await temporaryDirectory() })
    const task = await store.create({ taskId: 'task-invalid-usage', input: 'invalid' })
    const resourceUsage = {
      steps: 0,
      providerRequests: 0,
      toolCalls: 0,
      runTimeMs: 0,
      usage: { inputTokens: -1 },
    } as unknown as TaskResourceUsage

    await expect(
      store.update(
        task.taskId,
        task.version,
        { resourceUsage },
        { type: 'task.resource-usage', payload: resourceUsage },
      ),
    ).rejects.toMatchObject({ code: 'invalid-record' })
  })

  it('rejects malformed task ids before filesystem access', async () => {
    const store = createJsonTaskStore({ rootDir: await temporaryDirectory() })
    await expect(store.create({ taskId: '../escape', input: 'bad' })).rejects.toMatchObject({
      code: 'invalid-task-id',
    })
  })
})

const temporaryDirectories: string[] = []
const { mkdtemp, rm } = await import('node:fs/promises')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'crawler-task-store-'))
  temporaryDirectories.push(directory)
  return directory
}

process.on('exit', () => {
  for (const directory of temporaryDirectories) {
    void rm(directory, { recursive: true, force: true })
  }
})
