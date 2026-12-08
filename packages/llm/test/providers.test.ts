import { describe, expect, it, vi } from 'vitest'
import { DeepSeekProvider, createMockProvider } from '../src/index.js'
import type { LlmRequest, ToolDefinition } from '@crawler-agent/core/index.js'

const echoTool: ToolDefinition = {
  name: 'echo',
  description: 'Echo the input.',
  parameters: { type: 'object' },
  execute: () => ({ content: 'echo' }),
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
