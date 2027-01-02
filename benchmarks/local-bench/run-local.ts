import { spawn, execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parseRunnerBudgetEnv } from '../../apps/runner/src/budget.js'
import { parseRunnerResult } from '../../apps/runner/src/protocol.js'
import { sanitizeText, sanitizeValue } from '../../apps/runner/src/redaction.js'
import {
  parseRunnerSamplingEnv,
  type RunnerSamplingOptions,
} from '../../apps/runner/src/sampling.js'
import {
  evaluateAnswer,
  isSnapshotDriftRisk,
  summarizeRunResults,
  type BenchCase,
  type BenchGold,
  type BenchRunSummary,
  type RunCaseResult,
  type TokenUsage,
} from './evaluate.js'

const execFileAsync = promisify(execFile)
const DEFAULT_TIMEOUT_MS = 180_000

export interface RunnerInvocation {
  readonly exitCode: number
  readonly wallTimeMs: number
  readonly stdout: string
  readonly stderr: string
}

export interface RunnerInvocationRequest {
  readonly runner: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs: number
  readonly cwd: string
}

export type RunnerInvoker = (request: RunnerInvocationRequest) => Promise<RunnerInvocation>

export interface LocalBenchOptions {
  readonly runner: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly outputDirectory: string
  readonly profile?: 'balanced' | 'high-recall'
  readonly label?: string
  readonly runDate?: string
  readonly timeoutMs?: number
  readonly runnerCwd?: string
  readonly datasetDirectory?: string
  readonly casesPath?: string
  readonly goldPath?: string
  readonly manifestPath?: string
  readonly env?: NodeJS.ProcessEnv
  readonly invokeRunner?: RunnerInvoker
}

export interface LocalBenchSummary extends BenchRunSummary {
  readonly label?: string
  readonly profile: 'default' | 'balanced' | 'high-recall'
  readonly budgetProfile: 'balanced' | 'high-recall'
  readonly dataset?: unknown
  readonly runner: string
  readonly baseUrl: string
  readonly generatedAt: string
  readonly gitCommit?: string
  readonly gitDirtyFiles: readonly string[]
  readonly sampling: RunnerSamplingOptions
}

export interface LocalBenchRun {
  readonly resultsPath: string
  readonly summaryPath: string
  readonly results: readonly RunCaseResult[]
  readonly summary: LocalBenchSummary
}

export async function runLocalBenchmark(options: LocalBenchOptions): Promise<LocalBenchRun> {
  if (options.runner.trim().length === 0) {
    throw new Error('runner path must not be blank')
  }
  if (options.baseUrl.trim().length === 0) {
    throw new Error('baseUrl must not be blank')
  }
  if (options.apiKey.length === 0) {
    throw new Error('apiKey must not be blank')
  }
  if (options.outputDirectory.trim().length === 0) {
    throw new Error('outputDirectory must not be blank')
  }

  const datasetDirectory =
    options.datasetDirectory === undefined ? undefined : resolve(options.datasetDirectory)
  const casesPath =
    options.casesPath ??
    (datasetDirectory === undefined ? undefined : join(datasetDirectory, 'cases.jsonl'))
  const goldPath =
    options.goldPath ??
    (datasetDirectory === undefined ? undefined : join(datasetDirectory, 'gold.jsonl'))
  const manifestPath =
    options.manifestPath ??
    (datasetDirectory === undefined ? undefined : join(datasetDirectory, 'manifest.json'))
  if (casesPath === undefined || goldPath === undefined) {
    throw new Error('datasetDirectory or both casesPath and goldPath are required')
  }
  const cases = await readJsonl<BenchCase>(casesPath)
  const goldRows = await readJsonl<BenchGold>(goldPath)
  const goldById = new Map(goldRows.map((row) => [row.id, row] as const))
  for (const item of cases) {
    if (!goldById.has(item.id)) {
      throw new Error(`missing gold record for case ${item.id}`)
    }
  }

  const dataset = manifestPath === undefined ? undefined : await readOptionalJson(manifestPath)
  const snapshotDate = manifestSnapshotDate(dataset)
  const generatedAt = new Date().toISOString()
  const runDate = options.runDate ?? generatedAt.slice(0, 10)

  const outputDirectory = resolve(options.outputDirectory)
  const casesDirectory = join(outputDirectory, 'cases')
  const tracesDirectory = join(outputDirectory, 'traces')
  const h1TracesDirectory = join(outputDirectory, 'h1-traces')
  await mkdir(casesDirectory, { recursive: true })
  await mkdir(tracesDirectory, { recursive: true })
  await mkdir(h1TracesDirectory, { recursive: true })

  const invokeRunner = options.invokeRunner ?? spawnRunner
  const baseEnv = options.env ?? process.env
  const sampling = parseRunnerSamplingEnv(baseEnv)
  const baseRuntime = parseRunnerBudgetEnv(baseEnv)
  const budgetProfile = options.profile ?? baseRuntime.budgetProfile
  const childEnv: NodeJS.ProcessEnv = {
    ...baseEnv,
    CRAWLER_AGENT_BUDGET_PROFILE: budgetProfile,
  }
  const runnerCwd = options.runnerCwd ?? process.cwd()
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const results: RunCaseResult[] = []

  for (const item of cases) {
    const args = ['--baseurl', options.baseUrl, '--key', options.apiKey, 'prompt', item.question]
    const invocation = await invokeRunner({
      runner: options.runner,
      args,
      env: childEnv,
      timeoutMs,
      cwd: runnerCwd,
    })
    const stdout = sanitizeText(invocation.stdout, options.apiKey)
    const stderr = sanitizeText(invocation.stderr, options.apiKey)
    const stdoutPath = join(casesDirectory, `${item.id}.stdout.txt`)
    const stderrPath = join(casesDirectory, `${item.id}.stderr.txt`)
    await writeFile(stdoutPath, stdout, 'utf8')
    await writeFile(stderrPath, stderr, 'utf8')

    const parsed = parseRunnerResult(invocation.stdout)
    if ('errorCategory' in parsed) {
      results.push({
        caseId: item.id,
        status: 'output_error',
        exitCode: invocation.exitCode,
        wallTimeMs: invocation.wallTimeMs,
        errorCategory: 'output_error',
        error: sanitizeText(parsed.message, options.apiKey),
        stdoutPath,
        stderrPath,
      })
      continue
    }

    const traceOriginalPath = parsed.trace
    if (traceOriginalPath.length === 0) {
      results.push({
        caseId: item.id,
        status: 'output_error',
        exitCode: invocation.exitCode,
        wallTimeMs: invocation.wallTimeMs,
        errorCategory: 'output_error',
        error: 'runner result did not include a trace path',
        stdoutPath,
        stderrPath,
      })
      continue
    }

    const traceSourcePath = isAbsolute(traceOriginalPath)
      ? traceOriginalPath
      : resolve(runnerCwd, traceOriginalPath)
    let traceRecords: unknown[]
    let traceText: string
    try {
      traceText = await readFile(traceSourcePath, 'utf8')
      traceRecords = traceText
        .trimEnd()
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as unknown)
    } catch (error) {
      results.push({
        caseId: item.id,
        status: 'output_error',
        exitCode: invocation.exitCode,
        wallTimeMs: invocation.wallTimeMs,
        errorCategory: 'output_error',
        error: sanitizeText(
          `could not read runner trace: ${error instanceof Error ? error.message : String(error)}`,
          options.apiKey,
        ),
        stdoutPath,
        stderrPath,
      })
      continue
    }

    const sanitizedRecords = traceRecords.map((record) => sanitizeValue(record, options.apiKey))
    const tracePath = join(tracesDirectory, `${item.id}.jsonl`)
    await writeFile(
      tracePath,
      `${sanitizedRecords.map((record) => JSON.stringify(record)).join('\n')}\n`,
      'utf8',
    )

    const contextRecord = sanitizedRecords.find(
      (record) => isRecord(record) && record.role === 'context',
    )
    const contextRunTrace =
      isRecord(contextRecord) && isRecord(contextRecord.runTrace)
        ? contextRecord.runTrace
        : undefined
    const loadedH1Trace =
      contextRunTrace === undefined ? await loadRunStoreTrace(traceSourcePath) : undefined
    const runTrace = contextRunTrace ?? loadedH1Trace?.trace
    const observedBudgetProfile = readBudgetProfile(runTrace)
    if (observedBudgetProfile === undefined) {
      throw new Error(
        `case ${item.id}: trace did not report budget.profile (expected ${budgetProfile})`,
      )
    }
    if (observedBudgetProfile !== budgetProfile) {
      throw new Error(
        `case ${item.id}: trace budget profile ${observedBudgetProfile} does not match requested profile ${budgetProfile}`,
      )
    }
    const h1TracePath =
      loadedH1Trace === undefined ? undefined : join(h1TracesDirectory, `${item.id}.json`)
    if (loadedH1Trace !== undefined && h1TracePath !== undefined) {
      await writeFile(
        h1TracePath,
        `${JSON.stringify(sanitizeValue(loadedH1Trace.trace, options.apiKey), null, 2)}
`,
        'utf8',
      )
    }
    const status = normalizeStatus(runTrace?.status, invocation.exitCode)
    const usage = extractUsage(runTrace)
    const searchStats = extractSearchStats(runTrace)
    const answer = sanitizeText(parsed.answer, options.apiKey)
    const mechanical = evaluateAnswer(item.id, answer, goldById.get(item.id)!)
    const driftRisk = isSnapshotDriftRisk(item.as_of, snapshotDate, runDate)
    const completionReason = optionalStringField(runTrace, 'completionReason')
    const partial = runTrace?.partial === true
    const budgetResource = optionalStringField(runTrace, 'budgetResource')
    const finalizationTrigger = optionalStringField(runTrace, 'finalizationTrigger')

    results.push({
      caseId: item.id,
      status,
      exitCode: invocation.exitCode,
      wallTimeMs: invocation.wallTimeMs,
      answer,
      ...(completionReason === undefined ? {} : { completionReason }),
      ...(partial ? { partial: true } : {}),
      ...(budgetResource === undefined ? {} : { budgetResource }),
      ...(finalizationTrigger === undefined ? {} : { finalizationTrigger }),
      toolCalls: arrayLength(runTrace?.toolCalls),
      searchToolCalls: searchStats.searchToolCalls,
      searchNonEmpty: searchStats.searchNonEmpty,
      providerAttempts: arrayLength(runTrace?.providerAttempts),
      tokenUsageStatus: usage.status,
      ...(usage.usage === undefined ? {} : { usage: usage.usage }),
      mechanical,
      ...(snapshotDate === undefined || item.as_of === null
        ? {}
        : { snapshotDate, runDate, snapshotDriftRisk: driftRisk }),
      budgetProfile: observedBudgetProfile,
      tracePath,
      traceOriginalPath,
      ...(h1TracePath === undefined ? {} : { h1TracePath }),
      ...(loadedH1Trace === undefined ? {} : { h1TraceOriginalPath: loadedH1Trace.path }),
      stdoutPath,
      stderrPath,
    })
  }

  const resultsPath = join(outputDirectory, 'results.jsonl')
  const summaryPath = join(outputDirectory, 'summary.json')
  await writeFile(
    resultsPath,
    `${results.map((result) => JSON.stringify(result)).join('\n')}\n`,
    'utf8',
  )

  const gitInfo = await readGitMetadata(runnerCwd)
  const summary: LocalBenchSummary = {
    ...summarizeRunResults(results),
    ...(options.label === undefined ? {} : { label: options.label }),
    profile: options.profile ?? 'default',
    budgetProfile,
    ...(dataset === undefined ? {} : { dataset }),
    runner: options.runner,
    baseUrl: options.baseUrl,
    generatedAt,
    ...(gitInfo.commit === undefined ? {} : { gitCommit: gitInfo.commit }),
    gitDirtyFiles: gitInfo.dirtyFiles,
    sampling,
  }
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  return { resultsPath, summaryPath, results, summary }
}

async function spawnRunner(request: RunnerInvocationRequest): Promise<RunnerInvocation> {
  const startedAt = Date.now()
  return new Promise<RunnerInvocation>((resolvePromise, reject) => {
    const child = spawn(request.runner, [...request.args], {
      cwd: request.cwd,
      env: request.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, request.timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      const exitCode = timedOut ? 124 : (code ?? 1)
      resolvePromise({
        exitCode,
        wallTimeMs: Date.now() - startedAt,
        stdout,
        stderr: timedOut
          ? `${stderr}${stderr.length > 0 && !stderr.endsWith('\n') ? '\n' : ''}runner timed out after ${request.timeoutMs}ms\n`
          : stderr,
      })
    })
  })
}

async function loadRunStoreTrace(
  tracePath: string,
): Promise<
  { readonly path: string; readonly trace: Readonly<Record<string, unknown>> } | undefined
> {
  const match = /^trace-(.+)\.jsonl$/u.exec(basename(tracePath))
  const runId = match?.[1]
  if (runId === undefined || runId.length === 0) {
    return undefined
  }
  const candidate = join(dirname(tracePath), 'run-store', runId, 'trace.json')
  try {
    const parsed = JSON.parse(await readFile(candidate, 'utf8')) as unknown
    if (!isRecord(parsed)) {
      return undefined
    }
    return { path: candidate, trace: parsed }
  } catch {
    return undefined
  }
}

async function readJsonl<T>(path: string): Promise<T[]> {
  const text = await readFile(path, 'utf8')
  return text
    .trimEnd()
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as T)
}

async function readOptionalJson(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

async function readGitMetadata(cwd: string): Promise<{
  readonly commit?: string
  readonly dirtyFiles: readonly string[]
}> {
  try {
    const commitResult = await execFileAsync('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf8',
    })
    const statusResult = await execFileAsync('git', ['status', '--short'], {
      cwd,
      encoding: 'utf8',
    })
    const commit = commitResult.stdout.trim()
    const dirtyFiles = statusResult.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
    return {
      ...(commit.length === 0 ? {} : { commit }),
      dirtyFiles,
    }
  } catch {
    return { dirtyFiles: [] }
  }
}

function optionalStringField(
  runTrace: Readonly<Record<string, unknown>> | undefined,
  field: string,
): string | undefined {
  const value = runTrace?.[field]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function readBudgetProfile(
  runTrace: Readonly<Record<string, unknown>> | undefined,
): 'balanced' | 'high-recall' | undefined {
  const budget = runTrace?.budget
  if (!isRecord(budget)) {
    return undefined
  }
  return budget.profile === 'balanced' || budget.profile === 'high-recall'
    ? budget.profile
    : undefined
}

function extractUsage(runTrace: Readonly<Record<string, unknown>> | undefined): {
  readonly status: 'reported' | 'not-reported'
  readonly usage?: TokenUsage
} {
  if (runTrace === undefined) {
    return { status: 'not-reported' }
  }
  const observation = runTrace.usage
  if (!isRecord(observation) || observation.status !== 'reported' || !isRecord(observation.usage)) {
    return { status: 'not-reported' }
  }
  const usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } = {}
  if (typeof observation.usage.inputTokens === 'number') {
    usage.inputTokens = observation.usage.inputTokens
  }
  if (typeof observation.usage.outputTokens === 'number') {
    usage.outputTokens = observation.usage.outputTokens
  }
  if (typeof observation.usage.totalTokens === 'number') {
    usage.totalTokens = observation.usage.totalTokens
  }
  return { status: 'reported', ...(Object.keys(usage).length === 0 ? {} : { usage }) }
}

function extractSearchStats(runTrace: Readonly<Record<string, unknown>> | undefined): {
  readonly searchToolCalls: number
  readonly searchNonEmpty: boolean
} {
  const traceToolCalls = Array.isArray(runTrace?.toolCalls) ? runTrace.toolCalls : []
  const searchCalls = traceToolCalls.filter(
    (toolCall) => isRecord(toolCall) && toolCall.name === 'websearch',
  )
  return {
    searchToolCalls: searchCalls.length,
    searchNonEmpty: searchCalls.some((toolCall) => {
      if (!isRecord(toolCall) || !isRecord(toolCall.diagnostics)) {
        return false
      }
      const recall = toolCall.diagnostics.recall
      return (
        isRecord(recall) && typeof recall.retainedCount === 'number' && recall.retainedCount > 0
      )
    }),
  }
}

function normalizeStatus(
  value: unknown,
  exitCode: number,
): 'completed' | 'failed' | 'cancelled' | 'max-steps-reached' {
  if (
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled' ||
    value === 'max-steps-reached'
  ) {
    return value
  }
  return exitCode === 0 ? 'completed' : 'failed'
}

function arrayLength(value: unknown): number | undefined {
  return Array.isArray(value) ? value.length : undefined
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function manifestSnapshotDate(dataset: unknown): string | undefined {
  if (!isRecord(dataset)) {
    return undefined
  }
  return typeof dataset.snapshot_date === 'string' ? dataset.snapshot_date : undefined
}

function parseCliArgs(argv: readonly string[]): LocalBenchOptions {
  let runner = 'apps/runner/bin/crawler-agent-runner'
  let baseUrl: string | undefined
  let apiKey: string | undefined
  let outputDirectory: string | undefined
  let profile: 'balanced' | 'high-recall' | undefined
  let label: string | undefined
  let timeoutMs: number | undefined
  let datasetDirectory: string | undefined
  let casesPath: string | undefined
  let goldPath: string | undefined
  let manifestPath: string | undefined

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    const value = argv[index + 1]
    if (arg === undefined) continue
    if (arg === '--help' || arg === '-h') {
      throw new Error(usage())
    }
    if (value === undefined) {
      throw new Error(`missing value for ${arg}`)
    }
    index++
    switch (arg) {
      case '--runner':
        runner = value
        break
      case '--baseurl':
        baseUrl = value
        break
      case '--key':
        apiKey = value
        break
      case '--output':
        outputDirectory = value
        break
      case '--profile':
        if (value !== 'balanced' && value !== 'high-recall') {
          throw new Error('--profile must be balanced or high-recall')
        }
        profile = value
        break
      case '--label':
        label = value
        break
      case '--timeout-ms': {
        const parsed = Number(value)
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error('--timeout-ms must be a positive number')
        }
        timeoutMs = parsed
        break
      }
      case '--dataset':
        datasetDirectory = value
        break
      case '--cases':
        casesPath = value
        break
      case '--gold':
        goldPath = value
        break
      case '--manifest':
        manifestPath = value
        break
      default:
        throw new Error(`unknown argument: ${arg}\n${usage()}`)
    }
  }

  if (baseUrl === undefined || apiKey === undefined || outputDirectory === undefined) {
    throw new Error(usage())
  }
  return {
    runner,
    baseUrl,
    apiKey,
    outputDirectory,
    ...(profile === undefined ? {} : { profile }),
    ...(label === undefined ? {} : { label }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(datasetDirectory === undefined ? {} : { datasetDirectory }),
    ...(casesPath === undefined ? {} : { casesPath }),
    ...(goldPath === undefined ? {} : { goldPath }),
    ...(manifestPath === undefined ? {} : { manifestPath }),
  }
}

function usage(): string {
  return [
    'usage:',
    '  npx tsx benchmarks/local-bench/run-local.ts \\',
    '    --dataset <dir> --runner <path> --baseurl <url> --key <key> --output <dir> \\',
    '    [--profile balanced|high-recall] [--label <name>] [--timeout-ms <ms>]',
    '  Optional overrides: --cases <path> --gold <path> --manifest <path>',
  ].join('\n')
}

async function main(): Promise<void> {
  try {
    const options = parseCliArgs(process.argv.slice(2))
    const run = await runLocalBenchmark(options)
    process.stdout.write(
      `${JSON.stringify(
        {
          results: run.resultsPath,
          summary: run.summaryPath,
          metrics: run.summary,
        },
        null,
        2,
      )}\n`,
    )
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 2
  }
}

if (resolve(process.argv[1] ?? '') === resolve(fileURLToPath(import.meta.url))) {
  void main()
}
