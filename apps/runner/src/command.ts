import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentRunResult, Provider, Session, SessionRecord } from '@crawler-agent/core/index.js'
import { DeepSeekProvider } from '@crawler-agent/llm/index.js'
import { createJsonlRunStore } from '@crawler-agent/run-store/index.js'
import type { RunStore } from '@crawler-agent/run-store/index.js'
import type { WebSearchClient } from '@crawler-agent/tools-websearch/index.js'
import type { WebFetchClient } from '@crawler-agent/tools-webfetch/index.js'
import { RUNNER_SYSTEM_PROMPT, createRunnerHarness } from './harness.js'
import { parseRunnerArgs } from './args.js'
import { formatRunnerResult } from './protocol.js'
import { sanitizeText, sanitizeValue, truncateUtf8 } from './redaction.js'
import { parseRunnerBudgetEnv } from './budget.js'
import { parseRunnerSamplingEnv } from './sampling.js'
import { createFirecrawlFallback } from '@crawler-agent/tools-webfetch/index.js'
import { createRunnerSearchClient } from './search.js'
import { writeRunnerTrace } from './trace.js'

const MAX_ANSWER_BYTES = 1024 * 1024

export interface RunnerCommandDependencies {
  readonly provider?: Provider
  readonly searchClient?: WebSearchClient
  readonly fetchClient?: WebFetchClient
  readonly traceDirectory?: string
  readonly env?: NodeJS.ProcessEnv
}

export interface RunnerCommandOutcome {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export async function executeRunnerCommand(
  argv: readonly string[],
  dependencies: RunnerCommandDependencies = {},
): Promise<RunnerCommandOutcome> {
  let args
  try {
    args = parseRunnerArgs(argv)
  } catch (error) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `runner: ${error instanceof Error ? error.message : String(error)}\n`,
    }
  }

  const env = dependencies.env ?? process.env
  let sampling
  let runtime
  try {
    sampling = parseRunnerSamplingEnv(env)
    runtime = parseRunnerBudgetEnv(env)
  } catch (error) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `runner: ${error instanceof Error ? error.message : String(error)}\n`,
    }
  }
  const traceDirectory =
    dependencies.traceDirectory ?? (await mkdtemp(join(tmpdir(), 'crawler-agent-runner-')))
  const runStore = withSecretRedaction(
    createJsonlRunStore({ rootDir: join(traceDirectory, 'run-store') }),
    args.apiKey,
  )
  const provider =
    dependencies.provider ??
    new DeepSeekProvider({
      apiKey: args.apiKey,
      baseUrl: args.baseUrl,
      model: sampling.model,
      ...(sampling.temperature === undefined ? {} : { temperature: sampling.temperature }),
      ...(sampling.topP === undefined ? {} : { topP: sampling.topP }),
      ...(sampling.seed === undefined ? {} : { seed: sampling.seed }),
    })
  const searchClient = dependencies.searchClient ?? createRunnerSearchClient(env)
  const firecrawlKey = env.FIRECRAWL_API_KEY?.trim() || undefined
  let result: AgentRunResult
  let harness
  try {
    harness = await createRunnerHarness({
      provider,
      searchClient,
      runStore,
      budgetProfile: runtime.budgetProfile,
      ...(runtime.maxSteps === undefined ? {} : { maxSteps: runtime.maxSteps }),
      ...(runtime.toolTimeoutMs === undefined ? {} : { toolTimeoutMs: runtime.toolTimeoutMs }),
      ...(runtime.toolNames === undefined ? {} : { toolNames: runtime.toolNames }),
      ...(dependencies.fetchClient === undefined ? {} : { fetchClient: dependencies.fetchClient }),
      ...(firecrawlKey === undefined
        ? {}
        : { renderFallback: createFirecrawlFallback({ apiKey: firecrawlKey }) }),
    })
    result = await harness.run(args.prompt)
  } catch (error) {
    result = failedResult(error)
  } finally {
    await harness?.dispose()
  }

  const trace = await writeRunnerTrace(traceDirectory, {
    prompt: args.prompt,
    systemPrompt: RUNNER_SYSTEM_PROMPT,
    result,
    secret: args.apiKey,
  })
  const answer = truncateUtf8(sanitizeText(terminalAnswer(result), args.apiKey), MAX_ANSWER_BYTES)
  const stderr =
    result.status === 'completed'
      ? `runner: completed (${result.runId})\n`
      : `runner: ${result.status} (${result.runId})\n`
  return {
    exitCode: result.status === 'completed' ? 0 : 1,
    stdout: formatRunnerResult({ answer, outputs: [], trace }),
    stderr,
  }
}

function withSecretRedaction(store: RunStore, secret: string): RunStore {
  return {
    ...store,
    async beginRun(input) {
      const persistedSession: Session = {
        id: input.session.id,
        appendMessage(message) {
          input.session.appendMessage(message)
        },
        appendRun(record) {
          input.session.appendRun(record)
        },
        messages() {
          return input.session.messages()
        },
        records() {
          return sanitizeValue(input.session.records(), secret) as readonly SessionRecord[]
        },
      }
      const writer = await store.beginRun({ ...input, session: persistedSession })
      return {
        runId: writer.runId,
        sessionId: writer.sessionId,
        async commit(result) {
          await writer.commit(sanitizeValue(result, secret) as AgentRunResult)
        },
      }
    },
  }
}

function terminalAnswer(result: AgentRunResult): string {
  if (result.status === 'completed') {
    return result.answer
  }
  if (result.status === 'failed') {
    return `Agent failed: ${result.error}`
  }
  if (result.status === 'cancelled') {
    return `Agent cancelled: ${result.cancelReason}`
  }
  return 'Agent reached the maximum number of steps'
}

function failedResult(error: unknown): AgentRunResult {
  const now = new Date().toISOString()
  const message = error instanceof Error ? error.message : String(error)
  return {
    runId: 'runner-failed',
    sessionId: 'runner-failed',
    startedAt: now,
    completedAt: now,
    status: 'failed',
    steps: 0,
    error: message,
    errorCode: 'unknown',
    retryable: false,
    attempts: 0,
    metrics: {
      durationMs: 0,
      providerDurationMs: 0,
      providerAttempts: 0,
      providerRetries: 0,
      toolCalls: 0,
      toolDurationMs: 0,
    },
    toolCalls: [],
    events: [],
  }
}
