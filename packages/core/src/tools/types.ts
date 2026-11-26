export interface ToolSchema {
  readonly type: 'object'
  readonly properties?: Record<string, unknown>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface ToolResult {
  readonly content: string
  readonly isError?: boolean
}

export interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: ToolSchema
  execute(input: Record<string, unknown>): Promise<ToolResult> | ToolResult
}
