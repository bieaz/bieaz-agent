import type { LlmRequest, LlmResponse, Provider } from './types.js'
import type { ToolCall } from '@crawler-agent/core/index.js'

export interface MockScript {
  toolCall: ToolCall
  finalAnswer: (input: { toolResults: string[] }) => string
}

export class MockProvider implements Provider {
  private index = 0
  constructor(private readonly script: MockScript) {}
  async request(request: LlmRequest): Promise<LlmResponse> {
    const toolResults = request.messages
      .filter((message) => message.role === 'tool')
      .map((message) => message.content)
    if (this.index === 0) {
      this.index++
      return { type: 'tool-calls', toolCalls: [this.script.toolCall] }
    }
    return { type: 'final', content: this.script.finalAnswer({ toolResults }) }
  }
}

export function createMockProvider(script: MockScript): Provider {
  return new MockProvider(script)
}
