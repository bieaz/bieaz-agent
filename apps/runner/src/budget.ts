import type { RunBudgetProfileName } from '@crawler-agent/core/index.js'

export interface RunnerRuntimeOptions {
  readonly budgetProfile: RunBudgetProfileName
  readonly maxSteps?: number
  readonly toolTimeoutMs?: number
}

export function parseRunnerBudgetEnv(env: NodeJS.ProcessEnv): RunnerRuntimeOptions {
  const rawProfile = env.CRAWLER_AGENT_BUDGET_PROFILE?.trim()
  let budgetProfile: RunBudgetProfileName = 'balanced'
  if (rawProfile) {
    if (rawProfile !== 'balanced' && rawProfile !== 'high-recall') {
      throw new Error('invalid CRAWLER_AGENT_BUDGET_PROFILE: expected balanced or high-recall')
    }
    budgetProfile = rawProfile
  }

  const maxSteps = parseOptionalPositiveInteger(
    env.CRAWLER_AGENT_MAX_STEPS,
    'CRAWLER_AGENT_MAX_STEPS',
  )
  const toolTimeoutMs = parseOptionalPositiveInteger(
    env.CRAWLER_AGENT_TOOL_TIMEOUT_MS,
    'CRAWLER_AGENT_TOOL_TIMEOUT_MS',
  )

  return {
    budgetProfile,
    ...(maxSteps === undefined ? {} : { maxSteps }),
    ...(toolTimeoutMs === undefined ? {} : { toolTimeoutMs }),
  }
}

function parseOptionalPositiveInteger(value: string | undefined, name: string): number | undefined {
  const trimmed = value?.trim()
  if (!trimmed) {
    return undefined
  }
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`invalid ${name}: expected a positive integer`)
  }
  return parsed
}
