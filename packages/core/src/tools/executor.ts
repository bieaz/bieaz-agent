import type {
  ProcessToolResultOptions,
  ToolCall,
  ToolExecutionContext,
  ToolExecutionOptions,
  ToolPropertySchema,
  ToolResult,
} from './types.js'
import type { ToolRegistry } from './registry.js'
import { processToolResult } from './results.js'

export interface ToolExecution {
  readonly call: ToolCall
  readonly result: ToolResult
  readonly durationMs: number
}

export interface ToolExecutor {
  execute(call: ToolCall, options?: ToolExecutionOptions): Promise<ToolExecution>
}

export interface ToolRuntime extends ToolExecutor {
  list(): readonly import('./types.js').ToolDefinition[]
}

export function createToolExecutor(registry: ToolRegistry, timeoutMs = 5000): ToolExecutor {
  return {
    async execute(call, options = {}) {
      const started = performance.now()
      const effectiveTimeoutMs = Math.max(0, options.timeoutMs ?? timeoutMs)
      const resultOptions = resolveResultOptions(options)
      const executionController = new AbortController()
      const externalSignal = options.signal
      const onExternalAbort = () => executionController.abort(externalSignal?.reason)
      if (externalSignal?.aborted) {
        onExternalAbort()
      } else {
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        throwIfExecutionCancelled(executionController.signal, externalSignal)
        const tool = registry.get(call.name)
        if (!tool) {
          return finalizeFailure(call, `tool not found: ${call.name}`, started, resultOptions)
        }
        assertObject(call.arguments)
        const validationError = validateArguments(call.arguments, tool.parameters)
        if (validationError) {
          return finalizeFailure(call, validationError, started, resultOptions)
        }
        throwIfExecutionCancelled(executionController.signal, externalSignal)
        let timedOut = false
        timer = setTimeout(() => {
          timedOut = true
          executionController.abort('timeout')
        }, effectiveTimeoutMs)
        const context: ToolExecutionContext = {
          signal: executionController.signal,
          timeoutMs: effectiveTimeoutMs,
          ...(options.artifactStore === undefined ? {} : { artifactStore: options.artifactStore }),
        }
        const rawResult = await waitForTool(
          Promise.resolve().then(() => tool.execute(call.arguments, context)),
          executionController.signal,
          () =>
            timedOut
              ? new ToolTimeoutError(effectiveTimeoutMs)
              : new ToolExecutionCancelledError(externalSignal?.reason),
        )
        const result =
          resultOptions === undefined
            ? rawResult
            : await processToolResult(rawResult, resultOptions)
        return { call, result, durationMs: performance.now() - started }
      } catch (error) {
        if (error instanceof ToolExecutionCancelledError) {
          throw error
        }
        if (error instanceof ToolTimeoutError) {
          return finalizeFailure(call, error.message, started, resultOptions, 'timeout')
        }
        return finalizeFailure(
          call,
          error instanceof Error ? error.message : String(error),
          started,
          resultOptions,
        )
      } finally {
        clearTimeout(timer)
        externalSignal?.removeEventListener('abort', onExternalAbort)
      }
    },
  }
}

export function createToolRuntime(registry: ToolRegistry, timeoutMs = 5000): ToolRuntime {
  const executor = createToolExecutor(registry, timeoutMs)
  return {
    execute(call, options) {
      return executor.execute(call, options)
    },
    list() {
      return registry.list()
    },
  }
}

async function finalizeFailure(
  call: ToolCall,
  message: string,
  started: number,
  resultOptions: ProcessToolResultOptions | undefined,
  errorCode?: ToolResult['errorCode'],
): Promise<ToolExecution> {
  const rawResult: ToolResult = {
    content: message,
    isError: true,
    ...(errorCode === undefined ? {} : { errorCode }),
  }
  const result =
    resultOptions === undefined ? rawResult : await processToolResult(rawResult, resultOptions)
  return {
    call,
    result,
    durationMs: performance.now() - started,
  }
}

function resolveResultOptions(options: ToolExecutionOptions): ProcessToolResultOptions | undefined {
  if (
    options.resultBudget === undefined &&
    options.artifactStore === undefined &&
    options.deduplicator === undefined
  ) {
    return undefined
  }
  return {
    ...(options.resultBudget ?? {}),
    ...(options.artifactStore === undefined ? {} : { artifactStore: options.artifactStore }),
    ...(options.deduplicator === undefined ? {} : { deduplicator: options.deduplicator }),
  }
}

function validateArguments(
  values: Readonly<Record<string, unknown>>,
  schema: {
    readonly properties?: Readonly<Record<string, ToolPropertySchema>>
    readonly required?: readonly string[]
    readonly additionalProperties?: boolean
  },
): string | undefined {
  const required = schema.required ?? []
  const missing = required.filter((key) => values[key] === undefined)
  if (missing.length > 0) {
    return `missing required arguments: ${missing.join(', ')}`
  }

  const properties = schema.properties ?? {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) {
      continue
    }
    if (!Object.hasOwn(properties, key)) {
      if (schema.additionalProperties === false) {
        return `unexpected argument: ${key}`
      }
      continue
    }
    const propertySchema = properties[key]
    const error = propertySchema ? validateProperty(key, value, propertySchema) : undefined
    if (error) {
      return error
    }
  }
  return undefined
}

function validateProperty(
  path: string,
  value: unknown,
  schema: ToolPropertySchema,
): string | undefined {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `argument ${path} must be a string`
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return `argument ${path} must contain at least ${schema.minLength} character(s)`
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return `argument ${path} must contain at most ${schema.maxLength} character(s)`
      }
      if (schema.enum && !schema.enum.includes(value)) {
        return `argument ${path} must be one of: ${schema.enum.join(', ')}`
      }
      return undefined
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `argument ${path} must be a finite number`
      }
      return validateRange(path, value, schema.minimum, schema.maximum)
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return `argument ${path} must be an integer`
      }
      return validateRange(path, value, schema.minimum, schema.maximum)
    case 'boolean':
      return typeof value === 'boolean' ? undefined : `argument ${path} must be a boolean`
    case 'object':
      return validateObjectProperty(path, value, schema)
  }
}

function validateObjectProperty(
  path: string,
  value: unknown,
  schema: Extract<ToolPropertySchema, { type: 'object' }>,
): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `argument ${path} must be an object`
  }
  const required = schema.required ?? []
  const missing = required.filter((key) => (value as Record<string, unknown>)[key] === undefined)
  if (missing.length > 0) {
    return `missing required arguments: ${missing.map((key) => `${path}.${key}`).join(', ')}`
  }
  const properties = schema.properties ?? {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child === undefined) {
      continue
    }
    if (!Object.hasOwn(properties, key)) {
      if (schema.additionalProperties === false) {
        return `unexpected argument: ${path}.${key}`
      }
      continue
    }
    const childSchema = properties[key]
    if (!childSchema) {
      continue
    }
    const error = validateProperty(`${path}.${key}`, child, childSchema)
    if (error) {
      return error
    }
  }
  return undefined
}

function validateRange(
  path: string,
  value: number,
  minimum: number | undefined,
  maximum: number | undefined,
): string | undefined {
  if (minimum !== undefined && value < minimum) {
    return `argument ${path} must be at least ${minimum}`
  }
  if (maximum !== undefined && value > maximum) {
    return `argument ${path} must be at most ${maximum}`
  }
  return undefined
}

function assertObject(value: unknown): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('arguments must be an object')
  }
}

export class ToolExecutionCancelledError extends Error {
  constructor(readonly cancelReason: unknown) {
    super('tool execution cancelled')
    this.name = 'ToolExecutionCancelledError'
  }
}

class ToolTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`tool timed out after ${timeoutMs}ms`)
    this.name = 'ToolTimeoutError'
  }
}

function throwIfExecutionCancelled(
  executionSignal: AbortSignal,
  externalSignal: AbortSignal | undefined,
): void {
  if (executionSignal.aborted && externalSignal?.aborted) {
    throw new ToolExecutionCancelledError(externalSignal.reason)
  }
}

function waitForTool<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  createAbortError: () => Error,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(createAbortError())
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const settle = (callback: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const onAbort = () => settle(() => reject(createAbortError()))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    )
    if (signal.aborted) {
      onAbort()
    }
  })
}
