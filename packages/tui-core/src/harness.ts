import { createAgentLoop } from '@crawler-agent/core/index.js'
import { createSession, createToolExecutor, createToolRegistry } from '@crawler-agent/core/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'
import { webSearchPreset } from '@crawler-agent/tools-websearch/index.js'
import type { AgentRunResult, Session, ToolRegistry } from '@crawler-agent/core/index.js'
import type { Context, EventDispatcher, Plugin } from '@crawler-agent/runtime/index.js'
import type { Provider } from '@crawler-agent/core/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'

export interface MiniHarnessOptions {
  readonly provider: Provider
  readonly webSearch?: WebSearchClient
  readonly systemPrompt?: string
  readonly maxSteps?: number
}

export interface MiniHarness {
  readonly events: EventDispatcher
  readonly registry: ToolRegistry
  run(input: string): Promise<AgentRunResult>
}

export function createMiniHarness(options: MiniHarnessOptions): MiniHarness {
  const events = createEventDispatcher()
  const registry = createToolRegistry()
  const executor = createToolExecutor(registry)
  const loop = createAgentLoop({
    provider: options.provider,
    registry,
    executor,
    events,
    systemPrompt: options.systemPrompt ?? 'You are a helpful agent.',
  })
  const plugins: Plugin[] = []
  if (options.webSearch) {
    plugins.push(webSearchPreset({ client: options.webSearch }))
  }
  for (const plugin of plugins) {
    plugin.install({
      events,
      set: (key, value) => {
        if (key === 'toolRegistry') {
          // The preset service seam resolves to the harness-owned registry.
          void value
        }
      },
      get: <T>(key: string) => (key === 'toolRegistry' ? (registry as unknown as T) : undefined),
      require: <T>(key: string) => {
        if (key !== 'toolRegistry') {
          throw new Error(`service not found: ${key}`)
        }
        return registry as unknown as T
      },
      has: (key: string) => key === 'toolRegistry',
      use: () => undefined,
      dispose: () => undefined,
    } satisfies Context)
  }

  return {
    events,
    registry,
    run(input) {
      const session: Session = createSession(`tui-${Date.now()}`)
      return loop.run(session, input, { maxSteps: options.maxSteps ?? 4 })
    },
  }
}
