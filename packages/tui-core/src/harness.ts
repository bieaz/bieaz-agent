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
  AgentCheckpoint,
  AgentEventMap,
  AgentRunResult,
  CostEstimator,
  Provider,
  ProviderRetryPolicy,
  RunBudgetOverride,
  RunBudgetProfileInput,
  ToolRegistry,
} from '@crawler-agent/core/index.js'
import type { EventDispatcher, Plugin } from '@crawler-agent/runtime/index.js'
import type { RunStore } from '@crawler-agent/run-store/index.js'

export interface MiniHarnessOptions {
  readonly provider: Provider
  readonly plugins?: readonly Plugin[]
  readonly systemPrompt?: string
  readonly maxSteps?: number
  readonly toolTimeoutMs?: number
  readonly toolNames?: readonly string[]
}

export interface MiniHarnessRunOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly providerRetry?: Partial<ProviderRetryPolicy>
  readonly maxProviderRequests?: number
  readonly maxToolCalls?: number
  readonly inputMode?: 'append' | 'existing'
  readonly costEstimator?: CostEstimator
  readonly budgetProfile?: RunBudgetProfileInput
  readonly budgetOverride?: RunBudgetOverride
  readonly budget?: RunBudgetOverride
  readonly checkpoint?: (checkpoint: AgentCheckpoint) => void | Promise<void>
}

export interface MiniHarness {
  readonly events: EventDispatcher<AgentEventMap>
  readonly registry: ToolRegistry
  readonly runStore?: RunStore
  run(input: string, options?: MiniHarnessRunOptions): Promise<AgentRunResult>
  dispose(): Promise<void>
}

export async function createMiniHarness(options: MiniHarnessOptions): Promise<MiniHarness> {
  const events = createEventDispatcher<AgentEventMap>()
  const context = createContext(events)
  const registry = createToolRegistry()
  context.set(toolRegistryToken, registry)
  await installPlugins(context, options.plugins ?? [])
  const activeRegistry = createFilteredRegistry(registry, options.toolNames)
  const runtime = createToolRuntime(activeRegistry, options.toolTimeoutMs ?? 30_000)
  const loop = createAgentLoop({
    provider: options.provider,
    runtime,
    events,
    systemPrompt: options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
  })
  const runStore = context.get(runStoreToken)

  return {
    events,
    registry: activeRegistry,
    ...(runStore !== undefined ? { runStore } : {}),
    async run(input, runOptions) {
      const runId = randomUUID()
      const sessionId = randomUUID()
      const session = createSession(sessionId)
      const writer =
        runStore === undefined ? undefined : await runStore.beginRun({ runId, sessionId, session })
      const result = await loop.run(session, input, {
        maxSteps: options.maxSteps ?? 12,
        runId,
        ...(runOptions?.signal === undefined ? {} : { signal: runOptions.signal }),
        ...(runOptions?.timeoutMs === undefined ? {} : { timeoutMs: runOptions.timeoutMs }),
        ...(runOptions?.providerRetry === undefined
          ? {}
          : { providerRetry: runOptions.providerRetry }),
        ...(runOptions?.maxProviderRequests === undefined
          ? {}
          : { maxProviderRequests: runOptions.maxProviderRequests }),
        ...(runOptions?.maxToolCalls === undefined
          ? {}
          : { maxToolCalls: runOptions.maxToolCalls }),
        ...(runOptions?.inputMode === undefined ? {} : { inputMode: runOptions.inputMode }),
        ...(runOptions?.costEstimator === undefined
          ? {}
          : { costEstimator: runOptions.costEstimator }),
        ...(runStore === undefined ? {} : { artifactStore: runStore }),
        ...(runOptions?.budgetProfile === undefined
          ? {}
          : { budgetProfile: runOptions.budgetProfile }),
        ...(runOptions?.budgetOverride === undefined
          ? {}
          : { budgetOverride: runOptions.budgetOverride }),
        ...(runOptions?.budget === undefined ? {} : { budget: runOptions.budget }),
        ...(runOptions?.checkpoint === undefined ? {} : { checkpoint: runOptions.checkpoint }),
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

function createFilteredRegistry(
  registry: ToolRegistry,
  toolNames: readonly string[] | undefined,
): ToolRegistry {
  if (toolNames === undefined) {
    return registry
  }
  const allowed = new Set(toolNames)
  return {
    register(tool) {
      registry.register(tool)
    },
    get(name) {
      return allowed.has(name) ? registry.get(name) : undefined
    },
    require(name) {
      if (!allowed.has(name)) {
        throw new Error(`tool not found: ${name}`)
      }
      return registry.require(name)
    },
    list() {
      return registry.list().filter((tool) => allowed.has(tool.name))
    },
  }
}
