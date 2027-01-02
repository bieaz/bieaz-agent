import type { RunBudgetProfileName } from '@crawler-agent/core/index.js'

export interface RunnerRuntimeOptions {
  readonly budgetProfile: RunBudgetProfileName
  readonly maxSteps?: number
  readonly toolTimeoutMs?: number
  readonly toolNames?: readonly string[]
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
  const toolNames = parseOptionalToolNames(env.CRAWLER_AGENT_TOOL_NAMES)

  return {
    budgetProfile,
    ...(maxSteps === undefined ? {} : { maxSteps }),
    ...(toolTimeoutMs === undefined ? {} : { toolTimeoutMs }),
    ...(toolNames === undefined ? {} : { toolNames }),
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

const KNOWN_RUNNER_TOOL_NAMES = new Set([
  'websearch',
  'fetch_page',
  'parse_links',
  'extract_content',
  'crawl_site',
])

function parseOptionalToolNames(value: string | undefined): readonly string[] | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  const names = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
  if (names.length === 0) return undefined
  const unique = [...new Set(names)]
  const unknown = unique.find((name) => !KNOWN_RUNNER_TOOL_NAMES.has(name))
  if (unknown !== undefined) {
    throw new Error(`invalid CRAWLER_AGENT_TOOL_NAMES: unknown tool ${unknown}`)
  }
  return unique
}
