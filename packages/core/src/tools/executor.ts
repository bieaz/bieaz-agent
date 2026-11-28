import type { ToolCall, ToolPropertySchema, ToolResult } from './types.js'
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
        const validationError = validateArguments(call.arguments, tool.parameters)
        if (validationError) {
          return failure(call, validationError, started)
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
  key: string,
  value: unknown,
  schema: ToolPropertySchema,
): string | undefined {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `argument ${key} must be a string`
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return `argument ${key} must contain at least ${schema.minLength} character(s)`
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return `argument ${key} must contain at most ${schema.maxLength} character(s)`
      }
      if (schema.enum && !schema.enum.includes(value)) {
        return `argument ${key} must be one of: ${schema.enum.join(', ')}`
      }
      return undefined
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `argument ${key} must be a finite number`
      }
      return validateRange(key, value, schema.minimum, schema.maximum)
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return `argument ${key} must be an integer`
      }
      return validateRange(key, value, schema.minimum, schema.maximum)
    case 'boolean':
      return typeof value === 'boolean' ? undefined : `argument ${key} must be a boolean`
  }
}

function validateRange(
  key: string,
  value: number,
  minimum: number | undefined,
  maximum: number | undefined,
): string | undefined {
  if (minimum !== undefined && value < minimum) {
    return `argument ${key} must be at least ${minimum}`
  }
  if (maximum !== undefined && value > maximum) {
    return `argument ${key} must be at most ${maximum}`
  }
  return undefined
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
