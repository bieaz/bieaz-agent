export interface RunnerOutputFile {
  readonly path: string
  readonly content: string
}

export interface RunnerResult {
  readonly answer: string
  readonly outputs: readonly RunnerOutputFile[]
  readonly trace: string
}

export function formatRunnerResult(result: RunnerResult): string {
  return `<hb_result>\n${JSON.stringify(result, null, 2)}\n</hb_result>\n`
}
