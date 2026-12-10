export interface ToolSchema {
  readonly type: 'object'
  readonly properties?: Readonly<Record<string, ToolPropertySchema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

export type ToolPropertySchema =
  | {
      readonly type: 'string'
      readonly minLength?: number
      readonly maxLength?: number
      readonly enum?: readonly string[]
      readonly description?: string
    }
  | {
      readonly type: 'number' | 'integer'
      readonly minimum?: number
      readonly maximum?: number
      readonly description?: string
    }
  | {
      readonly type: 'boolean'
      readonly description?: string
    }
  | {
      readonly type: 'object'
      readonly properties?: Readonly<Record<string, ToolPropertySchema>>
      readonly required?: readonly string[]
      readonly additionalProperties?: boolean
      readonly description?: string
    }

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export type ToolErrorCode = 'timeout' | 'invalid-input' | 'not-found' | 'execution-error'

export interface ToolResult {
  readonly content: string
  readonly isError?: boolean
  readonly errorCode?: ToolErrorCode
}

export interface ToolExecutionOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export interface ToolExecutionContext {
  readonly signal: AbortSignal
  readonly timeoutMs: number
}

export interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: ToolSchema
  execute(
    input: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<ToolResult> | ToolResult
}
