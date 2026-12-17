export interface RunnerArgs {
  readonly baseUrl: string
  readonly apiKey: string
  readonly prompt: string
}

export class RunnerArgumentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RunnerArgumentError'
  }
}

export function parseRunnerArgs(argv: readonly string[]): RunnerArgs {
  if (argv.length !== 6) {
    throw new RunnerArgumentError('expected exactly: --baseurl <url> --key <key> prompt <prompt>')
  }
  const [baseUrlFlag, baseUrl, keyFlag, apiKey, promptCommand, prompt] = argv
  if (baseUrlFlag !== '--baseurl' || keyFlag !== '--key' || promptCommand !== 'prompt') {
    throw new RunnerArgumentError('expected exactly: --baseurl <url> --key <key> prompt <prompt>')
  }
  if (!baseUrl || !apiKey || prompt === undefined) {
    throw new RunnerArgumentError('baseurl, key, and prompt are required')
  }
  let parsedBaseUrl: URL
  try {
    parsedBaseUrl = new URL(baseUrl)
  } catch {
    throw new RunnerArgumentError('baseurl must be a valid URL')
  }
  if (parsedBaseUrl.protocol !== 'http:' && parsedBaseUrl.protocol !== 'https:') {
    throw new RunnerArgumentError('baseurl must use http or https')
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, prompt }
}
