import { createAgentLoop } from '@crawler-agent/core/index.js'
import { createSession, createToolExecutor, createToolRegistry } from '@crawler-agent/core/index.js'
import { createContext, createEventDispatcher } from '@crawler-agent/runtime/index.js'
import type { AgentRunResult, Provider, Session, ToolRegistry } from '@crawler-agent/core/index.js'
import type { EventDispatcher, Plugin } from '@crawler-agent/runtime/index.js'

export interface MiniHarnessOptions {
  readonly provider: Provider
  readonly plugins?: readonly Plugin[]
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
  const context = createContext(events)
  const registry = createToolRegistry()
  const executor = createToolExecutor(registry)
  const loop = createAgentLoop({
    provider: options.provider,
    registry,
    executor,
    events,
    systemPrompt: options.systemPrompt ?? 'You are a helpful agent.',
  })

  context.set('toolRegistry', registry)
  for (const plugin of options.plugins ?? []) {
    context.use(plugin)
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
