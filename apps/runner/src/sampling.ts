export interface RunnerSamplingOptions {
  readonly model: string
  readonly temperature?: number
  readonly topP?: number
  readonly seed?: number
}

const DEFAULT_MODEL = 'deepseek-chat'

export function parseRunnerSamplingEnv(env: NodeJS.ProcessEnv): RunnerSamplingOptions {
  const temperature = parseOptionalNumber(
    env.CRAWLER_AGENT_TEMPERATURE,
    'CRAWLER_AGENT_TEMPERATURE',
    { min: 0, max: 2 },
  )
  const topP = parseOptionalNumber(env.CRAWLER_AGENT_TOP_P, 'CRAWLER_AGENT_TOP_P', {
    min: 0,
    max: 1,
  })
  const seed = parseOptionalNumber(env.CRAWLER_AGENT_SEED, 'CRAWLER_AGENT_SEED', {
    integer: true,
  })
  const model = env.DEEPSEEK_MODEL?.trim() || DEFAULT_MODEL
  return {
    model,
    ...(temperature === undefined ? {} : { temperature }),
    ...(topP === undefined ? {} : { topP }),
    ...(seed === undefined ? {} : { seed }),
  }
}

function parseOptionalNumber(
  value: string | undefined,
  name: string,
  constraints: { readonly min?: number; readonly max?: number; readonly integer?: boolean },
): number | undefined {
  const trimmed = value?.trim()
  if (!trimmed) {
    return undefined
  }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed)) {
    throw new Error(`invalid ${name}: expected a finite number`)
  }
  if (constraints.integer === true && !Number.isSafeInteger(parsed)) {
    throw new Error(`invalid ${name}: expected an integer`)
  }
  if (constraints.min !== undefined && parsed < constraints.min) {
    throw new Error(`invalid ${name}: expected a value >= ${constraints.min}`)
  }
  if (constraints.max !== undefined && parsed > constraints.max) {
    throw new Error(`invalid ${name}: expected a value <= ${constraints.max}`)
  }
  return parsed
}
