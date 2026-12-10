import type { Message } from './session/types.js'
import type { ToolDefinition } from './tools/types.js'

export type AgentErrorCode =
  | 'invalid-request'
  | 'authentication'
  | 'authorization'
  | 'rate-limit'
  | 'timeout'
  | 'network'
  | 'server-error'
  | 'invalid-response'
  | 'content-policy'
  | 'resource-limit'
  | 'cancelled'
  | 'unknown'

export interface ProviderRequestErrorOptions {
  readonly code: AgentErrorCode
  readonly retryable: boolean
  readonly httpStatus?: number
  readonly retryAfterMs?: number
  readonly cause?: unknown
}

export class ProviderRequestError extends Error {
  readonly code: AgentErrorCode
  readonly retryable: boolean
  readonly httpStatus?: number
  readonly retryAfterMs?: number

  constructor(message: string, options: ProviderRequestErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ProviderRequestError'
    this.code = options.code
    this.retryable = options.retryable
    if (options.httpStatus !== undefined) {
      this.httpStatus = options.httpStatus
    }
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs
    }
  }
}

export interface ProviderRetryPolicy {
  readonly maxAttempts: number
  readonly requestTimeoutMs: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
  readonly totalBudgetMs: number
  readonly jitter: 'none' | 'full'
}

export const DEFAULT_PROVIDER_RETRY_POLICY: ProviderRetryPolicy = {
  maxAttempts: 3,
  requestTimeoutMs: 30_000,
  baseDelayMs: 500,
  maxDelayMs: 5_000,
  totalBudgetMs: 60_000,
  jitter: 'full',
}

export interface LlmRequest {
  readonly messages: readonly Message[]
  readonly tools: readonly ToolDefinition[]
}

export interface LlmUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
}

export type CostEstimator = (usage: LlmUsage) => number | undefined

export type ProviderStreamEvent =
  | {
      readonly type: 'text-delta'
      readonly delta: string
    }
  | {
      readonly type: 'tool-call-delta'
      readonly index: number
      readonly id?: string
      readonly name?: string
      readonly argumentsDelta?: string
    }
  | {
      readonly type: 'usage'
      readonly usage: LlmUsage
    }

export interface ProviderRequestOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export type LlmResponse = (
  | { readonly type: 'final'; readonly content: string }
  | {
      readonly type: 'tool-calls'
      readonly content?: string
      readonly toolCalls: readonly import('./tools/types.js').ToolCall[]
    }
) & {
  readonly usage?: LlmUsage
}

export interface Provider {
  request(request: LlmRequest, options?: ProviderRequestOptions): Promise<LlmResponse>
}

export interface StreamingProvider extends Provider {
  stream(request: LlmRequest, options?: ProviderRequestOptions): AsyncIterable<ProviderStreamEvent>
}
