import { definePlugin } from '@crawler-agent/runtime/index.js'
import type { Plugin, ServiceToken } from '@crawler-agent/runtime/index.js'
import { toolRegistryToken } from '@crawler-agent/core/index.js'
import type { ToolRegistry } from '@crawler-agent/core/index.js'

export interface EchoPluginOptions {
  readonly registryToken?: ServiceToken<ToolRegistry>
}

export function echoPreset(options: EchoPluginOptions = {}): Plugin {
  const registryToken = options.registryToken ?? toolRegistryToken
  return definePlugin('echo', (context) => {
    const registry = context.require(registryToken)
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
