import type { LlmRequest, LlmResponse, Provider } from './types.js'

export interface DeepSeekProviderOptions {
  readonly apiKey: string
  readonly baseUrl?: string | undefined
  readonly model?: string | undefined
  readonly fetchImpl?: typeof fetch
}

export class DeepSeekProvider implements Provider {
  constructor(private readonly options: DeepSeekProviderOptions) {}

  async request(request: LlmRequest): Promise<LlmResponse> {
    if (!this.options.apiKey) {
      throw new Error('DEEPSEEK_API_KEY is required')
    }
    const fetchImpl = this.options.fetchImpl ?? fetch
    const response = await fetchImpl(
      `${this.options.baseUrl ?? 'https://api.deepseek.com'}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify({
          model: this.options.model ?? 'deepseek-chat',
          messages: toWireMessages(request),
          tools: request.tools.map((tool) => ({
            type: 'function',
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          })),
        }),
      },
    )
    if (!response.ok) {
      throw new Error(`DeepSeek request failed: HTTP ${response.status}`)
    }
    const data = (await response.json()) as DeepSeekResponse
    const choice = data.choices[0]
    if (!choice) {
      throw new Error('DeepSeek response contained no choices')
    }
    const calls = (choice.message.tool_calls ?? []).map((call, index) => ({
      id: call.id ?? `call_${index}`,
      name: call.function.name,
      arguments: safeJson(call.function.arguments),
    }))
    if (calls.length > 0) {
      return { type: 'tool-calls', content: choice.message.content ?? '', toolCalls: calls }
    }
    return { type: 'final', content: choice.message.content ?? '' }
  }
}

interface DeepSeekResponse {
  choices: Array<{
    message: {
      content?: string
      tool_calls?: Array<{
        id?: string
        function: {
          name: string
          arguments: string
        }
      }>
    }
  }>
}

function toWireMessages(request: LlmRequest): Array<Record<string, unknown>> {
  const hasSystemMessage = request.messages.some((message) => message.role === 'system')
  const messages = hasSystemMessage
    ? request.messages
    : [{ role: 'system' as const, content: request.systemPrompt }, ...request.messages]

  return messages.map((message) => {
    switch (message.role) {
      case 'assistant': {
        const toolCalls = message.toolCalls ?? []
        if (toolCalls.length === 0) {
          return { role: 'assistant', content: message.content }
        }
        return {
          role: 'assistant',
          content: message.content,
          tool_calls: toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: {
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            },
          })),
        }
      }
      case 'tool':
        return {
          role: 'tool',
          tool_call_id: message.toolCallId,
          name: message.name,
          content: message.content,
        }
      default:
        return { role: message.role, content: message.content }
    }
  })
}

function safeJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return { value }
  }
}
