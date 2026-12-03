import { createAgentLoop, DEFAULT_SYSTEM_PROMPT } from '@crawler-agent/core/index.js'
import {
  createSession,
  createToolExecutor,
  createToolRegistry,
  toolRegistryToken,
} from '@crawler-agent/core/index.js'
import {
  createContext,
  createEventDispatcher,
  installPlugins,
} from '@crawler-agent/runtime/index.js'
import type {
  AgentEventMap,
  AgentRunResult,
  Provider,
  Session,
  ToolRegistry,
} from '@crawler-agent/core/index.js'
import type { EventDispatcher, Plugin } from '@crawler-agent/runtime/index.js'

export interface MiniHarnessOptions {
  readonly provider: Provider
  readonly plugins?: readonly Plugin[]
  readonly systemPrompt?: string
  readonly maxSteps?: number
}

export interface MiniHarness {
  readonly events: EventDispatcher<AgentEventMap>
  readonly registry: ToolRegistry
  run(input: string): Promise<AgentRunResult>
  dispose(): Promise<void>
}

export async function createMiniHarness(options: MiniHarnessOptions): Promise<MiniHarness> {
  const events = createEventDispatcher<AgentEventMap>()
  const context = createContext(events)
  const registry = createToolRegistry()
  const executor = createToolExecutor(registry)
  const loop = createAgentLoop({
    provider: options.provider,
    registry,
    executor,
    events,
    systemPrompt: options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
  })

  context.set(toolRegistryToken, registry)
  await installPlugins(context, options.plugins ?? [])

  return {
    events,
    registry,
    async run(input) {
      const session: Session = createSession(`tui-${Date.now()}`)
      return loop.run(session, input, { maxSteps: options.maxSteps ?? 4 })
    },
    dispose() {
      return context.dispose()
    },
  }
}
