import type { Message } from './session/types.js'
import type { ToolDefinition } from './tools/types.js'

export interface LlmRequest {
  readonly systemPrompt: string
  readonly messages: readonly Message[]
  readonly tools: readonly ToolDefinition[]
}

export type LlmResponse =
  | { readonly type: 'final'; readonly content: string }
  | {
      readonly type: 'tool-calls'
      readonly content?: string
      readonly toolCalls: readonly import('./tools/types.js').ToolCall[]
    }

export interface Provider {
  request(request: LlmRequest): Promise<LlmResponse>
}
