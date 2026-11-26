import type { ToolCall, ToolResult } from './types.js'
import type { ToolRegistry } from './registry.js'

export interface ToolExecution {
  readonly call: ToolCall
  readonly result: ToolResult
  readonly durationMs: number
}

export interface ToolExecutor {
  execute(call: ToolCall): Promise<ToolExecution>
}

export function createToolExecutor(registry: ToolRegistry, timeoutMs = 5000): ToolExecutor {
  return {
    async execute(call) {
      const started = performance.now()
      const tool = registry.get(call.name)
      if (!tool) {
        return failure(call, `tool not found: ${call.name}`, started)
      }
      try {
        assertObject(call.arguments)
        const missing = (tool.parameters.required ?? []).filter(
          (key) => call.arguments[key] === undefined,
        )
        if (missing.length > 0) {
          return failure(call, `missing required arguments: ${missing.join(', ')}`, started)
        }
        const result = await withTimeout(Promise.resolve(tool.execute(call.arguments)), timeoutMs)
        return { call, result, durationMs: performance.now() - started }
      } catch (error) {
        return failure(call, error instanceof Error ? error.message : String(error), started)
      }
    },
  }
}

function failure(call: ToolCall, message: string, started: number): ToolExecution {
  return {
    call,
    result: { content: message, isError: true },
    durationMs: performance.now() - started,
  }
}

function assertObject(value: unknown): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('arguments must be an object')
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`tool timed out after ${timeoutMs}ms`)),
          timeoutMs,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
