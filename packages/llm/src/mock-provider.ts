import type { LlmRequest, LlmResponse, Provider } from './types.js'
import type { ToolCall } from '@crawler-agent/core/index.js'

export interface MockScript {
  toolCall: ToolCall
  finalAnswer: (input: { toolResults: string[] }) => string
}

export type MockScriptEntry = { readonly response: LlmResponse } | { readonly error: Error }

export interface MockProviderOptions {
  readonly script?: readonly MockScriptEntry[]
  readonly toolCall?: ToolCall
  readonly finalAnswer?: (input: { toolResults: string[] }) => string
}

export class MockProvider implements Provider {
  private index = 0

  constructor(private readonly options: MockProviderOptions = {}) {}

  async request(request: LlmRequest): Promise<LlmResponse> {
    const script = this.options.script
    if (script && script.length > 0) {
      const entry = script[Math.min(this.index, script.length - 1)]
      if (!entry) {
        throw new Error('MockProvider script must not be empty')
      }
      this.index++
      if ('error' in entry) {
        throw entry.error
      }
      return entry.response
    }
    if (this.index > 0) {
      const toolResults = request.messages
        .filter((message) => message.role === 'tool')
        .map((message) => message.content)
      const finalAnswer = this.options.finalAnswer
      if (finalAnswer) {
        return { type: 'final', content: finalAnswer({ toolResults }) }
      }
      throw new Error('MockProvider requires a script, toolCall, or finalAnswer')
    }
    this.index++

    const toolCall =
      this.options.toolCall ??
      ({ id: 'mock-tool-call', name: 'echo', arguments: {} } satisfies ToolCall)
    if (request.tools.length === 0) {
      throw new Error('MockProvider cannot return a tool call when no tools are provided')
    }
    return { type: 'tool-calls', toolCalls: [toolCall] }
  }
}

export function createMockProvider(script: MockScript | MockProviderOptions = {}): Provider {
  if ('toolCall' in script || 'finalAnswer' in script) {
    return new MockProvider({
      ...(script.toolCall !== undefined ? { toolCall: script.toolCall } : {}),
      ...(script.finalAnswer !== undefined ? { finalAnswer: script.finalAnswer } : {}),
    })
  }
  return new MockProvider(script)
}
