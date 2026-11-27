import { describe, expect, it, vi } from 'vitest'
import { DeepSeekProvider, createMockProvider } from '../src/index.js'

describe('providers', () => {
  it('mock provider returns a tool call then a final answer', async () => {
    const provider = createMockProvider({
      toolCall: { id: '1', name: 'echo', arguments: { value: 'hello' } },
      finalAnswer: ({ toolResults }) => `received ${toolResults[0]}`,
    })
    const first = await provider.request({ systemPrompt: '', messages: [], tools: [] })
    expect(first.type).toBe('tool-calls')
    const second = await provider.request({
      systemPrompt: '',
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
      systemPrompt: 'You are a helpful agent.',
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
    const response = await provider.request({ systemPrompt: '', messages: [], tools: [] })
    expect(response.type).toBe('tool-calls')
    if (response.type === 'tool-calls') {
      expect(response.toolCalls[0]).toEqual({
        id: 'call-1',
        name: 'websearch',
        arguments: { query: 'node' },
      })
    }
  })
})
