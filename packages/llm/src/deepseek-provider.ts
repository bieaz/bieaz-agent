import { ProviderRequestError } from '@crawler-agent/core/index.js'
import type {
  LlmRequest,
  LlmResponse,
  LlmUsage,
  ProviderRequestOptions,
  ProviderStreamEvent,
  StreamingProvider,
} from './types.js'

export interface DeepSeekProviderOptions {
  readonly apiKey: string
  readonly baseUrl?: string | undefined
  readonly model?: string | undefined
  readonly fetchImpl?: typeof fetch
  readonly temperature?: number | undefined
  readonly topP?: number | undefined
  readonly seed?: number | undefined
}

export class DeepSeekProvider implements StreamingProvider {
  constructor(private readonly options: DeepSeekProviderOptions) {}

  async request(request: LlmRequest, options: ProviderRequestOptions = {}): Promise<LlmResponse> {
    if (!this.options.apiKey) {
      throw new ProviderRequestError('DEEPSEEK_API_KEY is required', {
        code: 'authentication',
        retryable: false,
      })
    }
    const fetchImpl = this.options.fetchImpl ?? fetch
    const lifecycle = createRequestLifecycle(options)

    try {
      const response = await fetchImpl(
        `${this.options.baseUrl ?? 'https://api.deepseek.com'}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.options.apiKey}`,
          },
          body: JSON.stringify(this.requestBody(request, false)),
          signal: lifecycle.signal,
        },
      )
      if (!response.ok) {
        throw providerErrorForStatus(response)
      }
      const data = await parseResponse(response)
      return toLlmResponse(data)
    } catch (error) {
      throw mapProviderError(error, options, lifecycle)
    } finally {
      lifecycle.cleanup()
    }
  }

  async *stream(
    request: LlmRequest,
    options: ProviderRequestOptions = {},
  ): AsyncIterable<ProviderStreamEvent> {
    if (!this.options.apiKey) {
      throw new ProviderRequestError('DEEPSEEK_API_KEY is required', {
        code: 'authentication',
        retryable: false,
      })
    }
    const fetchImpl = this.options.fetchImpl ?? fetch
    const lifecycle = createRequestLifecycle(options)

    try {
      const response = await fetchImpl(
        `${this.options.baseUrl ?? 'https://api.deepseek.com'}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.options.apiKey}`,
          },
          body: JSON.stringify(this.requestBody(request, true)),
          signal: lifecycle.signal,
        },
      )
      if (!response.ok) {
        throw providerErrorForStatus(response)
      }
      if (response.body === null) {
        throw invalidResponse('DeepSeek streaming response contained no body')
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finished = false
      try {
        while (!finished) {
          const result = await reader.read()
          if (result.done) {
            buffer += decoder.decode()
            const tail = drainSseData(buffer, true)
            for (const event of tail.events) {
              for (const streamEvent of toProviderStreamEvents(event)) {
                yield streamEvent
              }
              if (event === '[DONE]') {
                finished = true
                break
              }
            }
            break
          }

          buffer += decoder.decode(result.value, { stream: true })
          const drained = drainSseData(buffer, false)
          buffer = drained.remaining
          for (const event of drained.events) {
            if (event === '[DONE]') {
              finished = true
              break
            }
            for (const streamEvent of toProviderStreamEvents(event)) {
              yield streamEvent
            }
          }
        }
      } finally {
        if (!finished) {
          await reader.cancel().catch(() => undefined)
        }
        reader.releaseLock()
      }
    } catch (error) {
      throw mapProviderError(error, options, lifecycle)
    } finally {
      lifecycle.cleanup()
    }
  }

  private requestBody(request: LlmRequest, stream: boolean): Record<string, unknown> {
    return {
      model: this.options.model ?? 'deepseek-chat',
      ...(this.options.temperature === undefined ? {} : { temperature: this.options.temperature }),
      ...(this.options.topP === undefined ? {} : { top_p: this.options.topP }),
      ...(this.options.seed === undefined ? {} : { seed: this.options.seed }),
      messages: toWireMessages(request.messages),
      tools: request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      })),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    }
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
  usage?: unknown
}

interface RequestLifecycle {
  readonly signal: AbortSignal
  readonly timedOut: () => boolean
  readonly externalSignal: AbortSignal | undefined
  cleanup(): void
}

function createRequestLifecycle(options: ProviderRequestOptions): RequestLifecycle {
  const requestController = new AbortController()
  let timedOut = false
  const externalSignal = options.signal
  const onExternalAbort = () => requestController.abort(externalSignal?.reason)
  if (externalSignal?.aborted) {
    onExternalAbort()
  } else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timeout =
    options.timeoutMs === undefined
      ? undefined
      : setTimeout(
          () => {
            timedOut = true
            requestController.abort('timeout')
          },
          Math.max(0, options.timeoutMs),
        )
  return {
    signal: requestController.signal,
    timedOut: () => timedOut,
    externalSignal,
    cleanup() {
      clearTimeout(timeout)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    },
  }
}

function mapProviderError(
  error: unknown,
  options: ProviderRequestOptions,
  lifecycle: RequestLifecycle,
): ProviderRequestError {
  if (lifecycle.timedOut()) {
    return new ProviderRequestError(`DeepSeek request timed out after ${options.timeoutMs}ms`, {
      code: 'timeout',
      retryable: true,
      cause: error,
    })
  }
  if (lifecycle.externalSignal?.aborted) {
    return new ProviderRequestError('DeepSeek request cancelled', {
      code: 'cancelled',
      retryable: false,
      cause: error,
    })
  }
  if (error instanceof ProviderRequestError) {
    return error
  }
  if (isAbortError(error)) {
    return new ProviderRequestError('DeepSeek request was aborted', {
      code: 'cancelled',
      retryable: false,
      cause: error,
    })
  }
  return new ProviderRequestError(errorMessage(error), {
    code: 'network',
    retryable: true,
    cause: error,
  })
}

async function parseResponse(response: Response): Promise<DeepSeekResponse> {
  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    throw new ProviderRequestError('DeepSeek response contained invalid JSON', {
      code: 'invalid-response',
      retryable: false,
      cause: error,
    })
  }
  if (!isObject(data) || !Array.isArray(data.choices)) {
    throw invalidResponse('DeepSeek response contained no choices')
  }
  return data as unknown as DeepSeekResponse
}

function toLlmResponse(data: DeepSeekResponse): LlmResponse {
  const choice = data.choices[0]
  if (!isObject(choice) || !isObject(choice.message)) {
    throw invalidResponse('DeepSeek response contained no choices')
  }
  const message = choice.message
  if (message.content !== undefined && typeof message.content !== 'string') {
    throw invalidResponse('DeepSeek response contained invalid message content')
  }
  if (message.tool_calls !== undefined && !Array.isArray(message.tool_calls)) {
    throw invalidResponse('DeepSeek response contained invalid tool calls')
  }
  const nativeCalls = (message.tool_calls ?? []).map((call, index) => {
    if (
      !isObject(call) ||
      !isObject(call.function) ||
      typeof call.function.name !== 'string' ||
      typeof call.function.arguments !== 'string'
    ) {
      throw invalidResponse('DeepSeek response contained invalid tool calls')
    }
    return {
      id: typeof call.id === 'string' && call.id.length > 0 ? call.id : `call_${index}`,
      name: call.function.name,
      arguments: safeJson(call.function.arguments),
    }
  })
  const dsmlCalls =
    nativeCalls.length === 0 && typeof message.content === 'string'
      ? parseDsmlToolCalls(message.content)
      : undefined
  const calls = dsmlCalls ?? nativeCalls
  const content =
    dsmlCalls !== undefined ? '' : typeof message.content === 'string' ? message.content : ''
  const usage = parseUsage(data.usage)
  if (calls.length > 0) {
    return {
      type: 'tool-calls',
      content,
      toolCalls: calls,
      ...(usage === undefined ? {} : { usage }),
    }
  }
  return {
    type: 'final',
    content,
    ...(usage === undefined ? {} : { usage }),
  }
}

let dsmlCallSequence = 0

function parseDsmlToolCalls(content: string): LlmResponseToolCall[] | undefined {
  const trimmed = content.trim()
  const block = /^<｜｜DSML｜｜ calls>\s*([\s\S]*?)\s*<\/｜｜DSML｜｜ calls>$/u.exec(trimmed)
  if (block === null) {
    return undefined
  }
  const calls: LlmResponseToolCall[] = []
  for (const invoke of (block[1] ?? '').matchAll(
    /<｜｜DSML｜｜ invoke name="([^"]+)">([\s\S]*?)<\/｜｜DSML｜｜ invoke>/gu,
  )) {
    const name = invoke[1]?.trim() ?? ''
    if (name.length === 0) {
      continue
    }
    const args: Record<string, unknown> = {}
    for (const parameter of (invoke[2] ?? '').matchAll(
      /<｜｜DSML｜｜ parameter name="([^"]+)"(?: string="(true|false)")?>([\s\S]*?)<\/｜｜DSML｜｜ parameter>/gu,
    )) {
      const parameterName = parameter[1]?.trim() ?? ''
      if (parameterName.length === 0) {
        continue
      }
      const rawValue = decodeXmlEntities(parameter[3] ?? '').trim()
      args[parameterName] = parameter[2] === 'false' ? parseJsonValue(rawValue) : rawValue
    }
    calls.push({
      id: `call_dsml_${++dsmlCallSequence}`,
      name,
      arguments: args,
    })
  }
  return calls.length === 0 ? undefined : calls
}

interface LlmResponseToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Record<string, unknown>
}

function parseJsonValue(value: string): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/giu, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/gu, (_match, decimal: string) =>
      String.fromCodePoint(Number.parseInt(decimal, 10)),
    )
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&')
}

interface DeepSeekStreamChunk {
  choices?: unknown
  usage?: unknown
}

function drainSseData(
  buffer: string,
  flush: boolean,
): { readonly events: readonly string[]; readonly remaining: string } {
  const lines = buffer.split('\n')
  const remaining = lines.pop() ?? ''
  const events: string[] = []
  let dataLines: string[] = []
  const finishEvent = () => {
    if (dataLines.length > 0) {
      events.push(dataLines.join('\n'))
      dataLines = []
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line.length === 0) {
      finishEvent()
      continue
    }
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  if (flush) {
    const line = remaining.endsWith('\r') ? remaining.slice(0, -1) : remaining
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
    finishEvent()
    return { events, remaining: '' }
  }
  return { events, remaining }
}

function toProviderStreamEvents(data: string): readonly ProviderStreamEvent[] {
  if (data === '[DONE]') {
    return []
  }
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch (error) {
    throw new ProviderRequestError('DeepSeek stream contained invalid JSON', {
      code: 'invalid-response',
      retryable: false,
      cause: error,
    })
  }
  if (!isObject(value)) {
    throw invalidResponse('DeepSeek stream contained an invalid chunk')
  }
  const chunk = value as DeepSeekStreamChunk
  const events: ProviderStreamEvent[] = []
  if (chunk.choices !== undefined) {
    if (!Array.isArray(chunk.choices)) {
      throw invalidResponse('DeepSeek stream contained invalid choices')
    }
    for (const choice of chunk.choices) {
      if (!isObject(choice)) {
        throw invalidResponse('DeepSeek stream contained an invalid choice')
      }
      if (choice.delta === undefined) {
        continue
      }
      if (!isObject(choice.delta)) {
        throw invalidResponse('DeepSeek stream contained an invalid delta')
      }
      if (choice.delta.content !== undefined && choice.delta.content !== null) {
        if (typeof choice.delta.content !== 'string') {
          throw invalidResponse('DeepSeek stream contained invalid text content')
        }
        if (choice.delta.content.length > 0) {
          events.push({ type: 'text-delta', delta: choice.delta.content })
        }
      }
      if (choice.delta.tool_calls !== undefined) {
        if (!Array.isArray(choice.delta.tool_calls)) {
          throw invalidResponse('DeepSeek stream contained invalid tool calls')
        }
        for (const call of choice.delta.tool_calls) {
          if (!isObject(call) || !isObject(call.function)) {
            throw invalidResponse('DeepSeek stream contained invalid tool call delta')
          }
          const index = call.index
          if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
            throw invalidResponse('DeepSeek stream contained invalid tool call index')
          }
          if (call.id !== undefined && typeof call.id !== 'string') {
            throw invalidResponse('DeepSeek stream contained invalid tool call id')
          }
          if (call.function.name !== undefined && typeof call.function.name !== 'string') {
            throw invalidResponse('DeepSeek stream contained invalid tool call name')
          }
          if (
            call.function.arguments !== undefined &&
            typeof call.function.arguments !== 'string'
          ) {
            throw invalidResponse('DeepSeek stream contained invalid tool call arguments')
          }
          events.push({
            type: 'tool-call-delta',
            index,
            ...(call.id === undefined ? {} : { id: call.id }),
            ...(call.function.name === undefined ? {} : { name: call.function.name }),
            ...(call.function.arguments === undefined
              ? {}
              : { argumentsDelta: call.function.arguments }),
          })
        }
      }
    }
  }
  const usage = parseUsage(chunk.usage)
  if (usage !== undefined) {
    events.push({ type: 'usage', usage })
  }
  return events
}

function parseUsage(value: unknown): LlmUsage | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  if (!isObject(value)) {
    throw invalidResponse('DeepSeek response contained invalid usage')
  }
  const inputTokens = tokenValue(value.prompt_tokens)
  const outputTokens = tokenValue(value.completion_tokens)
  const totalTokens = tokenValue(value.total_tokens)
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return undefined
  }
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
  }
}

function tokenValue(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw invalidResponse('DeepSeek response contained invalid usage')
  }
  return value
}

function providerErrorForStatus(response: Response): ProviderRequestError {
  const status = response.status
  const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'))
  const metadata = {
    httpStatus: status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  }
  if (status === 401) {
    return new ProviderRequestError(`DeepSeek request failed: HTTP ${status}`, {
      ...metadata,
      code: 'authentication',
      retryable: false,
    })
  }
  if (status === 403) {
    return new ProviderRequestError(`DeepSeek request failed: HTTP ${status}`, {
      ...metadata,
      code: 'authorization',
      retryable: false,
    })
  }
  if (status === 408) {
    return new ProviderRequestError(`DeepSeek request failed: HTTP ${status}`, {
      ...metadata,
      code: 'timeout',
      retryable: true,
    })
  }
  if (status === 429) {
    return new ProviderRequestError(`DeepSeek request failed: HTTP ${status}`, {
      ...metadata,
      code: 'rate-limit',
      retryable: true,
    })
  }
  if (status >= 500) {
    return new ProviderRequestError(`DeepSeek request failed: HTTP ${status}`, {
      ...metadata,
      code: 'server-error',
      retryable: status === 500 || status === 502 || status === 503 || status === 504,
    })
  }
  return new ProviderRequestError(`DeepSeek request failed: HTTP ${status}`, {
    ...metadata,
    code: 'invalid-request',
    retryable: false,
  })
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) {
    return undefined
  }
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000
  }
  const date = Date.parse(trimmed)
  if (Number.isNaN(date)) {
    return undefined
  }
  return Math.max(0, date - Date.now())
}

function invalidResponse(message: string): ProviderRequestError {
  return new ProviderRequestError(message, {
    code: 'invalid-response',
    retryable: false,
  })
}

function toWireMessages(messages: LlmRequest['messages']): Array<Record<string, unknown>> {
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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error.name === 'AbortError' || error.name === 'DOMException')
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
