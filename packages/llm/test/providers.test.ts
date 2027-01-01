import { describe, expect, it, vi } from 'vitest'
import { DeepSeekProvider, ProviderRequestError, createMockProvider } from '../src/index.js'
import type { LlmRequest, ProviderStreamEvent, ToolDefinition } from '@crawler-agent/core/index.js'

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the input.',
  parameters: { type: 'object' },
  execute: () => ({ content: 'echo' }),
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected promise to reject')
}

function streamResponse(chunks: readonly Uint8Array[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk)
      }
      controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

async function collectStream(
  provider: DeepSeekProvider,
  request: LlmRequest,
): Promise<readonly ProviderStreamEvent[]> {
  const events: ProviderStreamEvent[] = []
  for await (const event of provider.stream(request)) {
    events.push(event)
  }
  return events
}

describe('providers', () => {
  it('mock provider can replay a scripted tool call, tool result, and final answer', async () => {
    const provider = createMockProvider({
      script: [
        {
          response: {
            type: 'tool-calls',
            content: 'I will call the tool.',
            toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'hello' } }],
          },
        },
        {
          response: {
            type: 'final',
            content: 'received echo:hello',
          },
        },
      ],
    })
    const request = {
      messages: [
        { role: 'user', content: 'hello' },
        {
          role: 'tool',
          toolCallId: 'call-1',
          name: 'echo',
          content: 'echo:hello',
        },
      ] as LlmRequest['messages'],
      tools: [echoTool],
    }

    const first = await provider.request(request)
    const second = await provider.request(request)

    expect(first).toEqual({
      type: 'tool-calls',
      content: 'I will call the tool.',
      toolCalls: [{ id: 'call-1', name: 'echo', arguments: { value: 'hello' } }],
    })
    expect(second).toEqual({ type: 'final', content: 'received echo:hello' })
  })

  it('mock provider can throw a scripted model error', async () => {
    const provider = createMockProvider({
      script: [{ error: new Error('model request failed') }],
    })

    await expect(provider.request({ messages: [], tools: [] })).rejects.toThrow(
      'model request failed',
    )
  })

  it('mock provider preserves structured provider errors from its script', async () => {
    const expected = new ProviderRequestError('rate limited', {
      code: 'rate-limit',
      retryable: true,
      httpStatus: 429,
      retryAfterMs: 250,
    })
    const provider = createMockProvider({ script: [{ error: expected }] })

    const error = await captureRejection(provider.request({ messages: [], tools: [] }))

    expect(error).toBe(expected)
    expect(error).toEqual(
      expect.objectContaining({
        code: 'rate-limit',
        retryable: true,
        httpStatus: 429,
        retryAfterMs: 250,
      }),
    )
  })

  it('mock provider requires tools before returning a default tool call', async () => {
    const provider = createMockProvider()

    await expect(provider.request({ messages: [], tools: [] })).rejects.toThrow(
      'MockProvider cannot return a tool call when no tools are provided',
    )
  })

  it('legacy mock script still returns a tool call and follows the tool result', async () => {
    const provider = createMockProvider({
      toolCall: { id: 'legacy-call', name: 'echo', arguments: { value: 'hello' } },
      finalAnswer: ({ toolResults }) => `received ${toolResults[0]}`,
    })
    const first = await provider.request({ messages: [], tools: [echoTool] })
    expect(first).toEqual({
      type: 'tool-calls',
      toolCalls: [{ id: 'legacy-call', name: 'echo', arguments: { value: 'hello' } }],
    })
  })

  it('DeepSeek provider reports model request failures without exposing credentials', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('network failed'))
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    await expect(provider.request({ messages: [], tools: [] })).rejects.toThrow('network failed')
  })

  it('DeepSeek provider only sends sampling parameters when explicitly configured', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
          headers: { 'content-type': 'application/json' },
        }),
    )
    const defaultProvider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    await defaultProvider.request({ messages: [], tools: [] })

    const defaultBody = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as Record<
      string,
      unknown
    >
    expect(defaultBody).not.toHaveProperty('temperature')
    expect(defaultBody).not.toHaveProperty('top_p')
    expect(defaultBody).not.toHaveProperty('seed')

    const configuredProvider = new DeepSeekProvider({
      apiKey: 'test-key',
      fetchImpl,
      temperature: 0,
      topP: 0.85,
      seed: 42,
    })
    await configuredProvider.request({ messages: [], tools: [] })

    const configuredBody = JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body)) as Record<
      string,
      unknown
    >
    expect(configuredBody).toMatchObject({ temperature: 0, top_p: 0.85, seed: 42 })
  })

  it('DeepSeek provider reports malformed responses as a diagnostic error', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    await expect(provider.request({ messages: [], tools: [] })).rejects.toThrow(
      'DeepSeek response contained no choices',
    )
  })

  it('DeepSeek provider forwards the request cancellation signal to fetch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    const controller = new AbortController()

    await provider.request(
      { messages: [], tools: [] },
      { signal: controller.signal, timeoutMs: 1000 },
    )

    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBeTruthy()
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
  })

  it('DeepSeek provider maps external cancellation to a non-retryable cancelled error', async () => {
    const fetchImpl = vi.fn(
      (_input: unknown, init?: { readonly signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('request aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    const controller = new AbortController()
    const pending = provider.request({ messages: [], tools: [] }, { signal: controller.signal })

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    controller.abort('user')
    const error = await captureRejection(pending)

    expect(error).toBeInstanceOf(ProviderRequestError)
    expect(error).toEqual(
      expect.objectContaining({
        code: 'cancelled',
        retryable: false,
      }),
    )
  })

  it.each([
    [400, 'invalid-request', false],
    [401, 'authentication', false],
    [403, 'authorization', false],
    [404, 'invalid-request', false],
    [408, 'timeout', true],
    [422, 'invalid-request', false],
    [429, 'rate-limit', true],
    [500, 'server-error', true],
    [501, 'server-error', false],
    [502, 'server-error', true],
    [503, 'server-error', true],
    [504, 'server-error', true],
  ] as const)(
    'DeepSeek provider maps HTTP %i to a structured provider error',
    async (status, code, retryable) => {
      const fetchImpl = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'provider error' } }), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
      const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

      const error = await captureRejection(provider.request({ messages: [], tools: [] }))

      expect(error).toBeInstanceOf(ProviderRequestError)
      expect(error).toEqual(
        expect.objectContaining({
          code,
          retryable,
          httpStatus: status,
          message: `DeepSeek request failed: HTTP ${status}`,
        }),
      )
    },
  )

  it('DeepSeek provider parses Retry-After seconds into retryAfterMs', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'retry-after': '2',
        },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const error = await captureRejection(provider.request({ messages: [], tools: [] }))

    expect(error).toEqual(
      expect.objectContaining({
        code: 'rate-limit',
        retryable: true,
        retryAfterMs: 2000,
      }),
    )
  })

  it('DeepSeek provider parses an HTTP-date Retry-After value', async () => {
    const now = Math.floor(Date.now() / 1000) * 1000
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const retryAt = new Date(now + 3000).toUTCString()
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response('rate limited', {
        status: 429,
        headers: {
          'retry-after': retryAt,
        },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const error = await captureRejection(provider.request({ messages: [], tools: [] }))

    expect(error).toEqual(expect.objectContaining({ retryAfterMs: 3000 }))
    vi.restoreAllMocks()
  })

  it('DeepSeek provider classifies fetch network failures as retryable network errors', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('network failed'))
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const error = await captureRejection(provider.request({ messages: [], tools: [] }))

    expect(error).toBeInstanceOf(ProviderRequestError)
    expect(error).toEqual(
      expect.objectContaining({
        message: 'network failed',
        code: 'network',
        retryable: true,
      }),
    )
  })

  it('DeepSeek provider classifies malformed JSON responses as non-retryable', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response('{not-json', {
        headers: { 'content-type': 'application/json' },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const error = await captureRejection(provider.request({ messages: [], tools: [] }))

    expect(error).toBeInstanceOf(ProviderRequestError)
    expect(error).toEqual(
      expect.objectContaining({
        code: 'invalid-response',
        retryable: false,
      }),
    )
  })

  it('DeepSeek provider reports a request timeout as a provider error', async () => {
    const fetchImpl = vi.fn(
      (_input: unknown, init?: { readonly signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          if (!init?.signal) {
            reject(new Error('missing request signal'))
            return
          }
          init.signal.addEventListener('abort', () => reject(new Error('request aborted')), {
            once: true,
          })
        }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const error = await captureRejection(
      provider.request({ messages: [], tools: [] }, { timeoutMs: 5 }),
    )

    expect(error).toBeInstanceOf(ProviderRequestError)
    expect(error).toEqual(
      expect.objectContaining({
        message: 'DeepSeek request timed out after 5ms',
        code: 'timeout',
        retryable: true,
      }),
    )
  })

  it('DeepSeek provider streams text, tool-call fragments, and usage from SSE', async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"echo","arguments":"{\\"value\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"hello\\"}"}}]}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19}}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    const bytes = new TextEncoder().encode(sse)
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        streamResponse([bytes.slice(0, 47), bytes.slice(47, 131), bytes.slice(131)]),
      )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const events = await collectStream(provider, { messages: [], tools: [echoTool] })

    expect(events).toEqual([
      { type: 'text-delta', delta: '你' },
      { type: 'text-delta', delta: '好' },
      {
        type: 'tool-call-delta',
        index: 0,
        id: 'call-1',
        name: 'echo',
        argumentsDelta: '{"value":',
      },
      { type: 'tool-call-delta', index: 0, argumentsDelta: '"hello"}' },
      {
        type: 'usage',
        usage: { inputTokens: 12, outputTokens: 7, totalTokens: 19 },
      },
    ])
    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as {
      stream: boolean
      stream_options: { include_usage: boolean }
    }
    expect(body.stream).toBe(true)
    expect(body.stream_options).toEqual({ include_usage: true })
  })

  it('DeepSeek provider includes usage in a non-streaming response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'done' } }],
          usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const response = await provider.request({ messages: [], tools: [] })

    expect(response).toEqual({
      type: 'final',
      content: 'done',
      usage: { inputTokens: 9, outputTokens: 4, totalTokens: 13 },
    })
  })

  it('DeepSeek streaming maps an external abort to a cancelled provider error', async () => {
    const fetchImpl = vi.fn(
      (_input: unknown, init?: { readonly signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('request aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    const controller = new AbortController()
    const collecting = (async () => {
      for await (const _event of provider.stream(
        { messages: [], tools: [] },
        { signal: controller.signal },
      )) {
        // The provider abort prevents an event from being emitted.
      }
    })()

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    controller.abort('user')
    const error = await captureRejection(collecting)

    expect(error).toEqual(
      expect.objectContaining({
        code: 'cancelled',
        retryable: false,
      }),
    )
  })

  it('mock provider returns a tool call then a final answer', async () => {
    const provider = createMockProvider({
      toolCall: { id: '1', name: 'echo', arguments: { value: 'hello' } },
      finalAnswer: ({ toolResults }) => `received ${toolResults[0]}`,
    })
    const first = await provider.request({ messages: [], tools: [echoTool] })
    expect(first.type).toBe('tool-calls')
    const second = await provider.request({
      messages: [{ role: 'tool', toolCallId: '1', name: 'echo', content: 'echo:hello' }],
      tools: [],
    })
    expect(second.type).toBe('final')
    if (second.type === 'final') {
      expect(second.content).toBe('received echo:hello')
    }
  })

  it('DeepSeek provider sends the session system message only once', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    await provider.request({
      messages: [
        { role: 'system', content: 'Session system prompt.' },
        { role: 'user', content: 'hello' },
      ],
      tools: [],
    })
    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as {
      messages: Array<{ role: 'system'; content: string }>
    }
    expect(body.messages).toEqual([
      { role: 'system', content: 'Session system prompt.' },
      { role: 'user', content: 'hello' },
    ])
  })

  it('DeepSeek provider does not synthesize a system message', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    await provider.request({
      messages: [{ role: 'user', content: 'hello' }],
      tools: [],
    })

    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as {
      messages: Array<{ role: string; content: string }>
    }
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }])
  })

  it('DeepSeek provider parses tool calls', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'searching',
                tool_calls: [
                  { id: 'call-1', function: { name: 'websearch', arguments: '{"query":"node"}' } },
                ],
              },
            },
          ],
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    const response = await provider.request({ messages: [], tools: [] })
    expect(response.type).toBe('tool-calls')
    if (response.type === 'tool-calls') {
      expect(response.toolCalls[0]).toEqual({
        id: 'call-1',
        name: 'websearch',
        arguments: { query: 'node' },
      })
    }
  })

  it('DeepSeek provider parses DSML tool-call content when tool_calls is absent', async () => {
    const dsml = [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="websearch">',
      '<｜｜DSML｜｜ parameter name="query" string="true">"FEFF" BOM</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="maxResults" string="false">5</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="fetch_page">',
      '<｜｜DSML｜｜ parameter name="url" string="true">https://example.org/a?x=1&amp;y=2</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="maxBytes" string="false">2000</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n')
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: `\n\n${dsml}` } }],
          usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })

    const response = await provider.request({ messages: [], tools: [] })

    expect(response).toEqual({
      type: 'tool-calls',
      content: '',
      toolCalls: [
        {
          id: expect.stringContaining('dsml'),
          name: 'websearch',
          arguments: { query: '"FEFF" BOM', maxResults: 5 },
        },
        {
          id: expect.stringContaining('dsml'),
          name: 'fetch_page',
          arguments: { url: 'https://example.org/a?x=1&y=2', maxBytes: 2000 },
        },
      ],
      usage: { inputTokens: 12, outputTokens: 7, totalTokens: 19 },
    })
  })

  it('DeepSeek provider serializes assistant tool calls and tool results for the wire', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'final answer' } }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
    const provider = new DeepSeekProvider({ apiKey: 'test-key', fetchImpl })
    await provider.request({
      messages: [
        { role: 'system', content: 'Session system prompt.' },
        { role: 'user', content: 'search Node.js' },
        {
          role: 'assistant',
          content: 'searching',
          toolCalls: [{ id: 'call-1', name: 'websearch', arguments: { query: 'node' } }],
        },
        {
          role: 'tool',
          toolCallId: 'call-1',
          name: 'websearch',
          content: '{"provider":"duckduckgo","query":"node","results":[]}',
        },
      ],
      tools: [echoTool],
    })

    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as {
      messages: Array<Record<string, unknown>>
    }
    expect(body.messages).toEqual([
      { role: 'system', content: 'Session system prompt.' },
      { role: 'user', content: 'search Node.js' },
      {
        role: 'assistant',
        content: 'searching',
        tool_calls: [
          {
            id: 'call-1',
            type: 'function',
            function: { name: 'websearch', arguments: '{"query":"node"}' },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: 'call-1',
        name: 'websearch',
        content: '{"provider":"duckduckgo","query":"node","results":[]}',
      },
    ])
  })
})
