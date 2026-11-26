import { definePlugin } from '@crawler-agent/runtime/index.js'
import type { ToolRegistry } from '@crawler-agent/core/index.js'

export interface EchoPluginOptions {
  readonly registryKey?: string
}

export function echoPreset(options: EchoPluginOptions = {}): ReturnType<typeof definePlugin> {
  const registryKey = options.registryKey ?? 'toolRegistry'
  return definePlugin('echo', (context) => {
    const registry = context.require<ToolRegistry>(registryKey)
    registry.register({
      name: 'echo',
      description: 'Echo the provided message. This is the canonical minimal tool preset example.',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'The message to return.' },
        },
        required: ['message'],
        additionalProperties: false,
      },
      execute(input) {
        const message = typeof input.message === 'string' ? input.message : ''
        if (!message.trim()) {
          return { content: 'message must not be blank', isError: true }
        }
        return { content: message }
      },
    })
  })
}
