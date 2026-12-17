import type { ToolCall, ToolResultMessageMetadata } from '../tools/types.js'

export type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage

export interface SystemMessage {
  readonly role: 'system'
  readonly content: string
}

export interface UserMessage {
  readonly role: 'user'
  readonly content: string
}

export interface AssistantMessage {
  readonly role: 'assistant'
  readonly content: string
  readonly toolCalls?: readonly ToolCall[]
}

export interface ToolMessage extends ToolResultMessageMetadata {
  readonly role: 'tool'
  readonly toolCallId: string
  readonly name: string
  readonly content: string
  readonly isError?: boolean
}

export type AgentStatus = 'completed' | 'max-steps-reached' | 'failed' | 'cancelled'
