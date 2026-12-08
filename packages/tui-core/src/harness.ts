import { randomUUID } from 'node:crypto'
import { createAgentLoop, DEFAULT_SYSTEM_PROMPT } from '@crawler-agent/core/index.js'
import {
  createSession,
  createToolRegistry,
  createToolRuntime,
  toolRegistryToken,
} from '@crawler-agent/core/index.js'
import {
  createContext,
  createEventDispatcher,
  installPlugins,
} from '@crawler-agent/runtime/index.js'
import { runStoreToken } from '@crawler-agent/run-store/index.js'
import type {
  AgentEventMap,
  AgentRunResult,
  Provider,
  ToolRegistry,
} from '@crawler-agent/core/index.js'
import type { EventDispatcher, Plugin } from '@crawler-agent/runtime/index.js'
import type { RunStore } from '@crawler-agent/run-store/index.js'

export interface MiniHarnessOptions {
  readonly provider: Provider
  readonly plugins?: readonly Plugin[]
  readonly systemPrompt?: string
  readonly maxSteps?: number
}

export interface MiniHarness {
  readonly events: EventDispatcher<AgentEventMap>
  readonly registry: ToolRegistry
  readonly runStore?: RunStore
  run(input: string): Promise<AgentRunResult>
  dispose(): Promise<void>
}

export async function createMiniHarness(options: MiniHarnessOptions): Promise<MiniHarness> {
  const events = createEventDispatcher<AgentEventMap>()
  const context = createContext(events)
  const registry = createToolRegistry()
  const runtime = createToolRuntime(registry)
  const loop = createAgentLoop({
    provider: options.provider,
    runtime,
    events,
    systemPrompt: options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
  })

  context.set(toolRegistryToken, registry)
  await installPlugins(context, options.plugins ?? [])
  const runStore = context.get(runStoreToken)

  return {
    events,
    registry,
    ...(runStore !== undefined ? { runStore } : {}),
    async run(input) {
      const runId = randomUUID()
      const sessionId = randomUUID()
      const session = createSession(sessionId)
      const writer =
        runStore === undefined ? undefined : await runStore.beginRun({ runId, sessionId, session })
      const result = await loop.run(session, input, {
        maxSteps: options.maxSteps ?? 4,
        runId,
      })
      if (writer !== undefined) {
        await writer.commit(result)
      }
      return result
    },
    dispose() {
      return context.dispose()
    },
  }
}
