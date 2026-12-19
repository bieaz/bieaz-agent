export interface RunnerOutputFile {
  readonly path: string
  readonly content: string
}

export interface RunnerResult {
  readonly answer: string
  readonly outputs: readonly RunnerOutputFile[]
  readonly trace: string
}

export interface RunnerOutputError {
  readonly errorCategory: 'output_error'
  readonly message: string
}

export type ParsedRunnerResult = RunnerResult | RunnerOutputError

const RESULT_OPEN = '<hb_result>'
const RESULT_CLOSE = '</hb_result>'

export function formatRunnerResult(result: RunnerResult): string {
  const body = JSON.stringify(result, null, 2).replace(/</gu, '\\u003c').replace(/>/gu, '\\u003e')
  return `<hb_result>\n${body}\n</hb_result>\n`
}

export function parseRunnerResult(stdout: string): ParsedRunnerResult {
  const openCount = countOccurrences(stdout, RESULT_OPEN)
  const closeCount = countOccurrences(stdout, RESULT_CLOSE)
  if (openCount !== 1 || closeCount !== 1) {
    return outputError('expected exactly one paired <hb_result> block')
  }
  const openIndex = stdout.indexOf(RESULT_OPEN)
  const closeIndex = stdout.indexOf(RESULT_CLOSE)
  if (openIndex < 0 || closeIndex < openIndex) {
    return outputError('result markers must be paired and ordered')
  }
  const body = stdout.slice(openIndex + RESULT_OPEN.length, closeIndex)

  let parsed: unknown
  try {
    parsed = JSON.parse(body) as unknown
  } catch {
    return outputError('result block does not contain valid JSON')
  }
  if (!isRecord(parsed) || typeof parsed.answer !== 'string') {
    return outputError('result must contain a string answer')
  }
  const outputs = parseOutputs(parsed.outputs)
  if (outputs === undefined) {
    return outputError('result outputs must be an array of path/content objects')
  }
  if (parsed.trace !== undefined && typeof parsed.trace !== 'string') {
    return outputError('result trace must be a string')
  }
  return {
    answer: parsed.answer,
    outputs,
    trace: parsed.trace ?? '',
  }
}

function countOccurrences(value: string, needle: string): number {
  let count = 0
  let index = 0
  while (index <= value.length) {
    const found = value.indexOf(needle, index)
    if (found < 0) {
      break
    }
    count++
    index = found + needle.length
  }
  return count
}

function parseOutputs(value: unknown): readonly RunnerOutputFile[] | undefined {
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value)) {
    return undefined
  }
  const outputs: RunnerOutputFile[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.path !== 'string' || typeof item.content !== 'string') {
      return undefined
    }
    outputs.push({ path: item.path, content: item.content })
  }
  return outputs
}

function outputError(message: string): RunnerOutputError {
  return { errorCategory: 'output_error', message }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
