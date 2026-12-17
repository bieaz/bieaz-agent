import { randomUUID } from 'node:crypto'
import type { AssistantMessage, ToolMessage } from '../session/index.js'
import { DEFAULT_PROVIDER_RETRY_POLICY, ProviderRequestError } from '../llm.js'
import type {
  AgentErrorCode,
  CostEstimator,
  LlmRequest,
  LlmResponse,
  LlmUsage,
  Provider,
  ProviderRetryPolicy,
  ProviderStreamEvent,
  StreamingProvider,
} from '../llm.js'
import { processToolResult, ToolExecutionCancelledError } from '../tools/index.js'
import type {
  ProcessToolResultOptions,
  ToolCall,
  ToolResult,
  ToolResultMessageMetadata,
  ToolResultObservation,
  ToolRuntime,
} from '../tools/index.js'
import type { AgentEventDispatcher, AgentEventMap } from '../events.js'
import {
  classifyUsage,
  createContextComposition,
  createTimingBreakdown,
} from '../observability/index.js'
import type { ContextComposition, SizeEstimate, TimingSegment } from '../observability/index.js'
import type {
  RecordedToolCall,
  RunCancelReason,
  RunEventRecord,
  RunMetrics,
  RunRecord,
  RunUsage,
  Session,
  SessionRecord,
} from '../session/index.js'

export const DEFAULT_SYSTEM_PROMPT = 'You are a helpful agent.'

export type AgentCheckpointReason = 'initial-input' | 'tool-batch' | 'before-provider-request'

export interface AgentCheckpoint {
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly reason: AgentCheckpointReason
  readonly sessionRecords: readonly SessionRecord[]
  readonly events: readonly RunEventRecord[]
  readonly steps: number
  readonly providerRequests: number
  readonly toolCalls: number
}

export interface AgentRunOptions {
  readonly maxSteps?: number
  readonly maxProviderRequests?: number
  readonly maxToolCalls?: number
  readonly inputMode?: 'append' | 'existing'
  readonly providerRetry?: Partial<ProviderRetryPolicy>
  readonly costEstimator?: CostEstimator
  readonly taskId?: string
  readonly runId: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly resultBudget?: import('../tools/index.js').ToolResultBudget
  readonly artifactStore?: import('../tools/index.js').ToolArtifactStore
  readonly deduplicator?: import('../tools/index.js').ToolResultDeduplicator
  readonly checkpoint?: (checkpoint: AgentCheckpoint) => void | Promise<void>
}

export type AgentRunResult = RunRecord & {
  readonly toolCalls: readonly RecordedToolCall[]
  readonly events: readonly RunEventRecord[]
}

export interface AgentLoop {
  run(session: Session, input: string, options: AgentRunOptions): Promise<AgentRunResult>
}

export interface AgentLoopDependencies {
  readonly provider: Provider
  readonly runtime: ToolRuntime
  readonly events: AgentEventDispatcher
  readonly systemPrompt?: string
}

export function createAgentLoop(dependencies: AgentLoopDependencies): AgentLoop {
  return {
    async run(session, input, options) {
      const maxSteps = options.maxSteps ?? 8
      const providerRetry = resolveProviderRetryPolicy(options.providerRetry)
      const resultOptions = resolveToolResultOptions(options)
      const { runId, taskId } = options
      const taskFields = taskId === undefined ? {} : { taskId }
      const startedAt = new Date().toISOString()
      const runStartedAt = performance.now()
      let steps = 0
      let eventSeq = 0
      let providerRequests = 0
      let currentProviderAttempts = 0
      let providerAttempts = 0
      let providerRetries = 0
      let providerDurationMs = 0
      let toolCalls = 0
      let toolDurationMs = 0
      let totalUsage: LlmUsage | undefined
      const maxProviderRequests = optionalLimit(options.maxProviderRequests)
      const maxToolCalls = optionalLimit(options.maxToolCalls)
      const recordedToolCalls: RecordedToolCall[] = []
      const recordedEvents: RunEventRecord[] = []
      const runController = new AbortController()
      const externalSignal = options.signal
      const onExternalAbort = () => {
        runController.abort(normalizeCancelReason(externalSignal?.reason))
      }
      if (externalSignal?.aborted) {
        onExternalAbort()
      } else {
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
      }
      const timeout =
        options.timeoutMs === undefined
          ? undefined
          : setTimeout(() => runController.abort('timeout'), Math.max(0, options.timeoutMs))

      const emitAndRecord = async <K extends keyof AgentEventMap & string>(
        type: K,
        event: AgentEventMap[K],
      ): Promise<void> => {
        recordedEvents.push({
          seq: ++eventSeq,
          at: new Date().toISOString(),
          ...taskFields,
          runId,
          type,
          payload: event,
        })
        await dependencies.events.emit(type, event)
      }

      const emitCheckpoint = async (reason: AgentCheckpointReason): Promise<void> => {
        if (options.checkpoint === undefined) {
          return
        }
        await options.checkpoint({
          ...taskFields,
          runId,
          sessionId: session.id,
          reason,
          sessionRecords: [...session.records()],
          events: [...recordedEvents],
          steps,
          providerRequests,
          toolCalls,
        })
      }

      let outcome: AgentOutcome
      try {
        await emitAndRecord('agent.started', {
          ...taskFields,
          runId,
          sessionId: session.id,
          input,
        })
        throwIfCancelled(runController.signal)
        if (options.inputMode !== 'existing') {
          const systemPrompt = dependencies.systemPrompt ?? DEFAULT_SYSTEM_PROMPT
          const hasSystemMessage = session.messages().some((message) => message.role === 'system')
          if (!hasSystemMessage) {
            session.appendMessage({ role: 'system', content: systemPrompt })
          }
          session.appendMessage({ role: 'user', content: input })
        }
        await emitCheckpoint('initial-input')

        while (steps < maxSteps) {
          throwIfCancelled(runController.signal)
          if (steps > 0) {
            await emitCheckpoint('before-provider-request')
          }
          steps++
          await emitAndRecord('agent.step', {
            ...taskFields,
            runId,
            sessionId: session.id,
            step: steps,
          })
          throwIfCancelled(runController.signal)
          currentProviderAttempts = 0
          const request: LlmRequest = {
            messages: session.messages(),
            tools: dependencies.runtime.list(),
          }
          const attemptResult = await requestProviderWithRetry({
            provider: dependencies.provider,
            request,
            signal: runController.signal,
            ...taskFields,
            runId,
            sessionId: session.id,
            step: steps,
            contextComposition: createContextComposition(estimateRequestContext(request)),
            policy: providerRetry,
            emitAndRecord,
            onDelta: async (delta, attemptId) => {
              await emitAndRecord('agent.delta', {
                ...taskFields,
                runId,
                sessionId: session.id,
                step: steps,
                attemptId,
                delta,
              })
            },
            onAttempt: () => {
              providerAttempts++
            },
            onAttemptDuration: (durationMs) => {
              providerDurationMs += durationMs
            },
            onRetry: () => {
              providerRetries++
            },
            onUsage: (usage) => {
              totalUsage = addLlmUsage(totalUsage, usage)
            },
            beforeAttempt: () => {
              if (maxProviderRequests !== undefined && providerRequests >= maxProviderRequests) {
                throw new ResourceLimitError('provider request limit reached')
              }
              providerRequests++
              currentProviderAttempts++
            },
          })
          const { response, attemptId } = attemptResult
          if (response.type === 'final') {
            const answer = response.content
            const message: AssistantMessage = { role: 'assistant', content: answer }
            session.appendMessage(message)
            outcome = { status: 'completed', answer }
            break
          }
          const assistant: AssistantMessage = {
            role: 'assistant',
            content: response.content ?? '',
            toolCalls: response.toolCalls,
          }
          session.appendMessage(assistant)
          for (const call of response.toolCalls) {
            throwIfCancelled(runController.signal)
            if (maxToolCalls !== undefined && toolCalls >= maxToolCalls) {
              throw new ResourceLimitError('tool call limit reached')
            }
            toolCalls++
            const toolStartedAt = performance.now()
            await emitAndRecord('tool.called', {
              ...taskFields,
              runId,
              sessionId: session.id,
              step: steps,
              attemptId,
              callId: call.id,
              name: call.name,
            })
            try {
              const execution = await dependencies.runtime.execute(call, {
                signal: runController.signal,
                ...(options.artifactStore === undefined
                  ? {}
                  : { artifactStore: options.artifactStore }),
              })
              const result =
                resultOptions === undefined
                  ? execution.result
                  : await processToolResult(execution.result, resultOptions)
              throwIfCancelled(runController.signal)
              toolDurationMs += execution.durationMs
              recordedToolCalls.push({
                call,
                result,
                durationMs: execution.durationMs,
              })
              session.appendMessage(toolMessage(call, result))
              await emitAndRecord(result.isError === true ? 'tool.failed' : 'tool.completed', {
                ...taskFields,
                runId,
                sessionId: session.id,
                step: steps,
                attemptId,
                callId: call.id,
                name: call.name,
                durationMs: execution.durationMs,
                ...toolResultObservation(result),
              })
            } catch (error) {
              if (error instanceof ToolExecutionCancelledError || runController.signal.aborted) {
                const cancelReason =
                  error instanceof ToolExecutionCancelledError
                    ? normalizeCancelReason(error.cancelReason)
                    : normalizeCancelReason(runController.signal.reason)
                const durationMs = performance.now() - toolStartedAt
                toolDurationMs += durationMs
                await emitAndRecord('tool.cancelled', {
                  ...taskFields,
                  runId,
                  sessionId: session.id,
                  step: steps,
                  attemptId,
                  callId: call.id,
                  name: call.name,
                  durationMs,
                  cancelReason,
                })
                throw new RunCancelledError(cancelReason)
              }
              throw error
            }
          }
          await emitCheckpoint('tool-batch')
        }
        throwIfCancelled(runController.signal)
        outcome ??= { status: 'max-steps-reached' }
      } catch (error) {
        if (runController.signal.aborted) {
          outcome = {
            status: 'cancelled',
            cancelReason: normalizeCancelReason(runController.signal.reason),
          }
        } else if (error instanceof ResourceLimitError) {
          outcome = {
            status: 'failed',
            error: error.message,
            errorCode: 'resource-limit',
            retryable: false,
            attempts: currentProviderAttempts,
          }
        } else {
          const providerError = toProviderRequestError(error)
          outcome = {
            status: 'failed',
            error: providerError.message,
            errorCode: providerError.code,
            retryable: providerError.retryable,
            attempts: currentProviderAttempts,
          }
        }
      }

      const completedAt = new Date().toISOString()
      const durationMs = Math.max(0, performance.now() - runStartedAt)
      const usage = finalizeRunUsage(totalUsage, options.costEstimator)
      const metrics: RunMetrics = {
        durationMs,
        providerDurationMs,
        providerAttempts,
        providerRetries,
        toolCalls,
        toolDurationMs,
      }
      let result: AgentRunResult
      if (outcome.status === 'completed') {
        await emitAndRecord('agent.completed', {
          ...taskFields,
          runId,
          sessionId: session.id,
          steps,
          answer: outcome.answer,
        })
        result = {
          ...taskFields,
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'completed',
          steps,
          answer: outcome.answer,
          ...(usage === undefined ? {} : { usage }),
          metrics,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      } else if (outcome.status === 'failed') {
        await emitAndRecord('agent.failed', {
          ...taskFields,
          runId,
          sessionId: session.id,
          error: outcome.error,
          errorCode: outcome.errorCode,
          retryable: outcome.retryable,
          attempts: outcome.attempts,
        })
        result = {
          ...taskFields,
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'failed',
          steps,
          error: outcome.error,
          ...(usage === undefined ? {} : { usage }),
          metrics,
          errorCode: outcome.errorCode,
          retryable: outcome.retryable,
          attempts: outcome.attempts,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      } else if (outcome.status === 'max-steps-reached') {
        await emitAndRecord('agent.max-steps-reached', {
          ...taskFields,
          runId,
          sessionId: session.id,
          steps,
        })
        result = {
          ...taskFields,
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'max-steps-reached',
          steps,
          ...(usage === undefined ? {} : { usage }),
          metrics,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      } else {
        await emitAndRecord('agent.cancelled', {
          ...taskFields,
          runId,
          sessionId: session.id,
          steps,
          cancelReason: outcome.cancelReason,
        })
        result = {
          ...taskFields,
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'cancelled',
          cancelReason: outcome.cancelReason,
          steps,
          ...(usage === undefined ? {} : { usage }),
          metrics,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      }

      externalSignal?.removeEventListener('abort', onExternalAbort)
      clearTimeout(timeout)
      session.appendRun(result)
      return result
    },
  }
}

type AgentOutcome =
  | { readonly status: 'completed'; readonly answer: string }
  | {
      readonly status: 'failed'
      readonly error: string
      readonly errorCode: AgentErrorCode
      readonly retryable: boolean
      readonly attempts: number
    }
  | { readonly status: 'max-steps-reached' }
  | { readonly status: 'cancelled'; readonly cancelReason: RunCancelReason }

type EmitAndRecord = <K extends keyof AgentEventMap & string>(
  type: K,
  event: AgentEventMap[K],
) => Promise<void>

interface RequestProviderWithRetryOptions {
  readonly provider: Provider
  readonly request: LlmRequest
  readonly signal: AbortSignal
  readonly taskId?: string
  readonly runId: string
  readonly sessionId: string
  readonly step: number
  readonly contextComposition: ContextComposition
  readonly policy: ProviderRetryPolicy
  readonly emitAndRecord: EmitAndRecord
  readonly onDelta: (delta: string, attemptId: string) => Promise<void>
  readonly onAttempt: () => void
  readonly onAttemptDuration: (durationMs: number) => void
  readonly onRetry: () => void
  readonly onUsage: (usage: LlmUsage) => void
  readonly beforeAttempt: () => void
}

interface ProviderAttemptResult {
  readonly response: LlmResponse
  readonly attemptId: string
}

async function requestProviderWithRetry(
  options: RequestProviderWithRetryOptions,
): Promise<ProviderAttemptResult> {
  const {
    provider,
    request,
    signal,
    taskId,
    runId,
    sessionId,
    step,
    contextComposition,
    policy,
    emitAndRecord,
  } = options
  const taskFields = taskId === undefined ? {} : { taskId }
  const budgetStartedAt = performance.now()
  const streamingProvider = asStreamingProvider(provider)
  let attempt = 0
  let pendingRetryWaitMs = 0
  let lastError: ProviderRequestError | undefined

  while (attempt < policy.maxAttempts) {
    throwIfCancelled(signal)
    if (attempt > 0 && performance.now() - budgetStartedAt >= Math.max(0, policy.totalBudgetMs)) {
      break
    }

    attempt++
    options.beforeAttempt()
    options.onAttempt()
    const attemptId = randomUUID()
    const attemptStartedAt = performance.now()
    await emitAndRecord('provider.attempt.started', {
      ...taskFields,
      runId,
      sessionId,
      step,
      attempt,
      attemptId,
      maxAttempts: policy.maxAttempts,
      contextComposition,
    })
    throwIfCancelled(signal)

    try {
      const requestOptions = {
        signal,
        timeoutMs: policy.requestTimeoutMs,
      }
      let response: LlmResponse
      let usage: LlmUsage | undefined
      let attemptSegments: readonly TimingSegment[] = [
        { stage: 'provider-request', durationMs: performance.now() - attemptStartedAt },
      ]
      if (streamingProvider === undefined) {
        response = await awaitWithCancellation(provider.request(request, requestOptions), signal)
        assertLlmResponse(response)
        usage = response.usage
      } else {
        const collected = await collectStreamingResponse(
          streamingProvider,
          request,
          requestOptions,
          {
            signal,
            onDelta: (delta) => options.onDelta(delta, attemptId),
          },
        )
        response = collected.response
        usage = collected.usage
        attemptSegments = collected.timing
      }
      throwIfCancelled(signal)
      assertLlmResponse(response)
      const usageObservation = classifyUsage(usage)
      if (usage !== undefined) {
        options.onUsage(usage)
        await emitAndRecord('provider.attempt.usage', {
          ...taskFields,
          runId,
          sessionId,
          step,
          attempt,
          attemptId,
          maxAttempts: policy.maxAttempts,
          usage: usageObservation,
        })
      }
      const timingSegments: TimingSegment[] = [
        ...(pendingRetryWaitMs > 0
          ? [{ stage: 'retry-wait' as const, durationMs: pendingRetryWaitMs }]
          : []),
        ...attemptSegments,
      ]
      await emitAndRecord('provider.attempt.completed', {
        ...taskFields,
        runId,
        sessionId,
        step,
        attempt,
        attemptId,
        maxAttempts: policy.maxAttempts,
        durationMs: performance.now() - attemptStartedAt,
        usage: usageObservation,
        timingBreakdown: createTimingBreakdown(timingSegments),
      })
      throwIfCancelled(signal)
      return { response, attemptId }
    } catch (error) {
      if (signal.aborted) {
        throw new RunCancelledError(normalizeCancelReason(signal.reason))
      }
      const providerError = toProviderRequestError(error)
      lastError = providerError
      const failedTiming = createTimingBreakdown([
        ...(pendingRetryWaitMs > 0
          ? [{ stage: 'retry-wait' as const, durationMs: pendingRetryWaitMs }]
          : []),
        { stage: 'provider-request', durationMs: performance.now() - attemptStartedAt },
      ])
      await emitAndRecord('provider.attempt.failed', {
        ...taskFields,
        runId,
        sessionId,
        step,
        attempt,
        attemptId,
        maxAttempts: policy.maxAttempts,
        durationMs: performance.now() - attemptStartedAt,
        timingBreakdown: failedTiming,
        errorCode: providerError.code,
        retryable: providerError.retryable,
        ...(providerError.httpStatus === undefined ? {} : { httpStatus: providerError.httpStatus }),
        ...(providerError.retryAfterMs === undefined
          ? {}
          : { retryAfterMs: providerError.retryAfterMs }),
      })
      throwIfCancelled(signal)
      if (!providerError.retryable || attempt >= policy.maxAttempts) {
        throw providerError
      }

      const retryDelayMs = calculateRetryDelayMs(providerError, attempt, policy)
      const remainingBudgetMs =
        Math.max(0, policy.totalBudgetMs) - (performance.now() - budgetStartedAt)
      if (retryDelayMs >= remainingBudgetMs) {
        throw providerError
      }
      await emitAndRecord('provider.retry.scheduled', {
        ...taskFields,
        runId,
        sessionId,
        step,
        attempt,
        attemptId,
        nextAttempt: attempt + 1,
        retryDelayMs,
        errorCode: providerError.code,
        ...(providerError.httpStatus === undefined ? {} : { httpStatus: providerError.httpStatus }),
      })
      options.onRetry()
      throwIfCancelled(signal)
      const retryWaitStartedAt = performance.now()
      await delay(retryDelayMs, signal)
      pendingRetryWaitMs = performance.now() - retryWaitStartedAt
    } finally {
      options.onAttemptDuration(Math.max(0, performance.now() - attemptStartedAt))
    }
  }

  throw (
    lastError ??
    new ProviderRequestError('provider request failed', {
      code: 'unknown',
      retryable: false,
    })
  )
}

interface CollectedStreamingResponse {
  readonly response: LlmResponse
  readonly usage?: LlmUsage
  readonly timing: readonly TimingSegment[]
}

async function collectStreamingResponse(
  provider: StreamingProvider,
  request: LlmRequest,
  requestOptions: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
  options: {
    readonly signal: AbortSignal
    readonly onDelta: (delta: string) => Promise<void>
  },
): Promise<CollectedStreamingResponse> {
  const startedAt = performance.now()
  let firstEventAt: number | undefined
  let streamCompletedAt: number | undefined
  const fragments = new Map<number, { id: string; name: string; arguments: string }>()
  const text: string[] = []
  let usage: LlmUsage | undefined
  let completed = false
  const iterator = provider.stream(request, requestOptions)[Symbol.asyncIterator]()

  try {
    while (true) {
      const next = await awaitWithCancellation(iterator.next(), options.signal)
      if (next.done) {
        completed = true
        streamCompletedAt = performance.now()
        break
      }
      firstEventAt ??= performance.now()
      const event = next.value
      assertProviderStreamEvent(event)
      if (event.type === 'text-delta') {
        text.push(event.delta)
        await options.onDelta(event.delta)
        continue
      }
      if (event.type === 'usage') {
        usage = mergeLlmUsage(usage, event.usage)
        continue
      }

      const fragment = fragments.get(event.index) ?? { id: '', name: '', arguments: '' }
      fragment.id += event.id ?? ''
      fragment.name += event.name ?? ''
      fragment.arguments += event.argumentsDelta ?? ''
      fragments.set(event.index, fragment)
    }
  } catch (error) {
    closeAsyncIterator(iterator)
    if (options.signal.aborted) {
      throw new RunCancelledError(normalizeCancelReason(options.signal.reason))
    }
    throw error
  }

  if (!completed) {
    closeAsyncIterator(iterator)
  }

  const completedAt = streamCompletedAt ?? performance.now()
  const firstResponseAt = firstEventAt ?? completedAt

  const content = text.join('')
  const toolCalls = [...fragments.entries()]
    .sort(([left], [right]) => left - right)
    .map(([index, fragment]) => {
      if (fragment.name.length === 0) {
        throw invalidResponse('provider returned a streamed tool call without a name')
      }
      return {
        id: fragment.id.length === 0 ? `call_${index}` : fragment.id,
        name: fragment.name,
        arguments: safeJsonArguments(fragment.arguments),
      }
    })

  if (toolCalls.length > 0) {
    return {
      response: { type: 'tool-calls', content, toolCalls },
      ...(usage === undefined ? {} : { usage }),
      timing: [
        { stage: 'provider-request', durationMs: Math.max(0, firstResponseAt - startedAt) },
        { stage: 'streaming', durationMs: Math.max(0, completedAt - firstResponseAt) },
      ],
    }
  }
  return {
    response: { type: 'final', content },
    ...(usage === undefined ? {} : { usage }),
    timing: [
      { stage: 'provider-request', durationMs: Math.max(0, firstResponseAt - startedAt) },
      { stage: 'streaming', durationMs: Math.max(0, completedAt - firstResponseAt) },
    ],
  }
}

function asStreamingProvider(provider: Provider): StreamingProvider | undefined {
  const candidate = provider as Provider & {
    readonly stream?: StreamingProvider['stream']
  }
  return typeof candidate.stream === 'function' ? (candidate as StreamingProvider) : undefined
}

function closeAsyncIterator(iterator: AsyncIterator<ProviderStreamEvent>): void {
  try {
    const result = iterator.return?.()
    if (result !== undefined) {
      void result.catch(() => undefined)
    }
  } catch {
    // The provider may not support explicit stream closure.
  }
}

function addLlmUsage(current: LlmUsage | undefined, next: LlmUsage): LlmUsage {
  return mergeLlmUsage(current, next)
}

function mergeLlmUsage(current: LlmUsage | undefined, next: LlmUsage): LlmUsage {
  const inputTokens = addOptionalNumber(current?.inputTokens, next.inputTokens)
  const outputTokens = addOptionalNumber(current?.outputTokens, next.outputTokens)
  const totalTokens = addOptionalNumber(current?.totalTokens, next.totalTokens)
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
  }
}

function addOptionalNumber(
  current: number | undefined,
  next: number | undefined,
): number | undefined {
  if (current === undefined && next === undefined) {
    return undefined
  }
  return (current ?? 0) + (next ?? 0)
}

function finalizeRunUsage(
  usage: LlmUsage | undefined,
  costEstimator: CostEstimator | undefined,
): RunUsage | undefined {
  if (usage === undefined) {
    return undefined
  }
  let estimatedCostUsd: number | undefined
  if (costEstimator !== undefined) {
    try {
      const estimate = costEstimator(usage)
      if (estimate !== undefined && Number.isFinite(estimate) && estimate >= 0) {
        estimatedCostUsd = estimate
      }
    } catch {
      // Cost estimation is observability metadata and must not fail the Run.
    }
  }
  return {
    ...usage,
    ...(estimatedCostUsd === undefined ? {} : { estimatedCostUsd }),
  }
}

function isLlmUsage(value: unknown): value is LlmUsage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const usage = value as Record<string, unknown>
  return (
    (usage.inputTokens === undefined || isTokenCount(usage.inputTokens)) &&
    (usage.outputTokens === undefined || isTokenCount(usage.outputTokens)) &&
    (usage.totalTokens === undefined || isTokenCount(usage.totalTokens))
  )
}

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function assertProviderStreamEvent(event: unknown): asserts event is ProviderStreamEvent {
  if (typeof event !== 'object' || event === null || !('type' in event)) {
    throw invalidResponse('provider returned an invalid stream event')
  }
  const candidate = event as Record<string, unknown>
  if (candidate.type === 'text-delta') {
    if (typeof candidate.delta !== 'string') {
      throw invalidResponse('provider returned an invalid text delta')
    }
    return
  }
  if (candidate.type === 'usage') {
    if (!isLlmUsage(candidate.usage)) {
      throw invalidResponse('provider returned invalid usage')
    }
    return
  }
  if (candidate.type === 'tool-call-delta') {
    if (
      typeof candidate.index !== 'number' ||
      !Number.isInteger(candidate.index) ||
      candidate.index < 0 ||
      (candidate.id !== undefined && typeof candidate.id !== 'string') ||
      (candidate.name !== undefined && typeof candidate.name !== 'string') ||
      (candidate.argumentsDelta !== undefined && typeof candidate.argumentsDelta !== 'string')
    ) {
      throw invalidResponse('provider returned an invalid tool call delta')
    }
    return
  }
  throw invalidResponse('provider returned an invalid stream event')
}

function safeJsonArguments(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Preserve the raw fragment so the tool runtime can report validation instead of crashing.
  }
  return { value }
}

function resolveProviderRetryPolicy(
  overrides: Partial<ProviderRetryPolicy> | undefined,
): ProviderRetryPolicy {
  return {
    maxAttempts: integerAtLeast(
      overrides?.maxAttempts,
      1,
      DEFAULT_PROVIDER_RETRY_POLICY.maxAttempts,
    ),
    requestTimeoutMs: integerAtLeast(
      overrides?.requestTimeoutMs,
      0,
      DEFAULT_PROVIDER_RETRY_POLICY.requestTimeoutMs,
    ),
    baseDelayMs: integerAtLeast(
      overrides?.baseDelayMs,
      0,
      DEFAULT_PROVIDER_RETRY_POLICY.baseDelayMs,
    ),
    maxDelayMs: integerAtLeast(overrides?.maxDelayMs, 0, DEFAULT_PROVIDER_RETRY_POLICY.maxDelayMs),
    totalBudgetMs: integerAtLeast(
      overrides?.totalBudgetMs,
      0,
      DEFAULT_PROVIDER_RETRY_POLICY.totalBudgetMs,
    ),
    jitter:
      overrides?.jitter === 'none' || overrides?.jitter === 'full'
        ? overrides.jitter
        : DEFAULT_PROVIDER_RETRY_POLICY.jitter,
  }
}

function integerAtLeast(value: number | undefined, minimum: number, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= minimum
    ? Math.floor(value)
    : fallback
}

function calculateRetryDelayMs(
  error: ProviderRequestError,
  attempt: number,
  policy: ProviderRetryPolicy,
): number {
  if (error.retryAfterMs !== undefined && Number.isFinite(error.retryAfterMs)) {
    return Math.max(0, Math.ceil(error.retryAfterMs))
  }
  const exponentialDelayMs = Math.min(
    Math.max(0, policy.maxDelayMs),
    Math.max(0, policy.baseDelayMs) * 2 ** Math.max(0, attempt - 1),
  )
  return policy.jitter === 'full'
    ? Math.floor(Math.random() * (exponentialDelayMs + 1))
    : Math.floor(exponentialDelayMs)
}

function delay(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new RunCancelledError(normalizeCancelReason(signal.reason)))
  }
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      clearTimeout(timer)
      cleanup()
      reject(new RunCancelledError(normalizeCancelReason(signal.reason)))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(
      () => {
        cleanup()
        resolve()
      },
      Math.max(0, delayMs),
    )
  })
}

class ResourceLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ResourceLimitError'
  }
}

class RunCancelledError extends Error {
  constructor(readonly cancelReason: RunCancelReason) {
    super(`run cancelled: ${cancelReason}`)
    this.name = 'RunCancelledError'
  }
}

function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new RunCancelledError(normalizeCancelReason(signal.reason))
  }
}

function awaitWithCancellation<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new RunCancelledError(normalizeCancelReason(signal.reason)))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new RunCancelledError(normalizeCancelReason(signal.reason)))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function normalizeCancelReason(reason: unknown): RunCancelReason {
  if (reason === 'user' || reason === 'timeout' || reason === 'shutdown' || reason === 'unknown') {
    return reason
  }
  if (
    typeof reason === 'object' &&
    reason !== null &&
    'name' in reason &&
    reason.name === 'TimeoutError'
  ) {
    return 'timeout'
  }
  return 'unknown'
}

function toProviderRequestError(error: unknown): ProviderRequestError {
  if (error instanceof ProviderRequestError) {
    return error
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    isAgentErrorCode(error.code) &&
    'retryable' in error &&
    typeof error.retryable === 'boolean'
  ) {
    const message =
      'message' in error && typeof error.message === 'string'
        ? error.message
        : 'provider request failed'
    return new ProviderRequestError(message, {
      code: error.code,
      retryable: error.retryable,
      ...('httpStatus' in error && typeof error.httpStatus === 'number'
        ? { httpStatus: error.httpStatus }
        : {}),
      ...('retryAfterMs' in error && typeof error.retryAfterMs === 'number'
        ? { retryAfterMs: error.retryAfterMs }
        : {}),
      cause: error,
    })
  }
  return new ProviderRequestError(error instanceof Error ? error.message : String(error), {
    code: 'unknown',
    retryable: false,
    cause: error,
  })
}

function isAgentErrorCode(value: unknown): value is AgentErrorCode {
  return (
    value === 'invalid-request' ||
    value === 'authentication' ||
    value === 'authorization' ||
    value === 'rate-limit' ||
    value === 'timeout' ||
    value === 'network' ||
    value === 'server-error' ||
    value === 'invalid-response' ||
    value === 'content-policy' ||
    value === 'resource-limit' ||
    value === 'cancelled' ||
    value === 'unknown'
  )
}

function assertLlmResponse(response: unknown): asserts response is LlmResponse {
  if (typeof response !== 'object' || response === null) {
    throw invalidResponse('provider returned an invalid response')
  }
  const candidate = response as { type?: unknown; content?: unknown; toolCalls?: unknown }
  if (candidate.type === 'final') {
    if (typeof candidate.content !== 'string') {
      throw invalidResponse('provider returned an invalid final response')
    }
    return
  }
  if (candidate.type === 'tool-calls') {
    if (!Array.isArray(candidate.toolCalls)) {
      throw invalidResponse('provider returned an invalid tool-calls response')
    }
    if (candidate.content !== undefined && typeof candidate.content !== 'string') {
      throw invalidResponse('provider returned an invalid tool-calls response')
    }
    if (!candidate.toolCalls.every(isToolCall)) {
      throw invalidResponse('provider returned an invalid tool-calls response')
    }
    return
  }
  throw invalidResponse('provider returned an invalid response')
}

function invalidResponse(message: string): ProviderRequestError {
  return new ProviderRequestError(message, {
    code: 'invalid-response',
    retryable: false,
  })
}

function isToolCall(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const candidate = value as { id?: unknown; name?: unknown; arguments?: unknown }
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.name === 'string' &&
    candidate.name.length > 0 &&
    typeof candidate.arguments === 'object' &&
    candidate.arguments !== null &&
    !Array.isArray(candidate.arguments)
  )
}

function estimateRequestContext(request: LlmRequest): {
  readonly systemPrompt: SizeEstimate
  readonly messages: SizeEstimate
  readonly toolSchema: SizeEstimate
  readonly toolResults: SizeEstimate
  readonly projected: SizeEstimate
} {
  const systemPrompt = request.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n')
  const messages = request.messages.filter(
    (message) => message.role !== 'system' && message.role !== 'tool',
  )
  const toolResults = request.messages.filter((message) => message.role === 'tool')
  const raw = {
    bytes:
      estimateSize(systemPrompt).bytes +
      estimateSize(messages).bytes +
      estimateSize(request.tools).bytes +
      estimateSize(toolResults).bytes,
    estimatedTokens:
      estimateSize(systemPrompt).estimatedTokens +
      estimateSize(messages).estimatedTokens +
      estimateSize(request.tools).estimatedTokens +
      estimateSize(toolResults).estimatedTokens,
  }

  return {
    systemPrompt: estimateSize(systemPrompt),
    messages: estimateSize(messages),
    toolSchema: estimateSize(request.tools),
    toolResults: estimateSize(toolResults),
    projected: raw,
  }
}

function estimateSize(value: unknown): SizeEstimate {
  if (Array.isArray(value) && value.length === 0) {
    return { bytes: 0, estimatedTokens: 0 }
  }
  const serialized = JSON.stringify(value) ?? ''
  const bytes = Buffer.byteLength(serialized, 'utf8')
  return { bytes, estimatedTokens: Math.ceil(bytes / 4) }
}

function toolMessage(call: ToolCall, result: ToolResult): ToolMessage {
  return {
    role: 'tool',
    toolCallId: call.id,
    name: call.name,
    content: result.content,
    isError: result.isError === true,
    ...toolResultMetadata(result),
  }
}

function toolResultObservation(result: ToolResult): ToolResultObservation {
  const providerContextBytes =
    result.providerContextBytes ?? Buffer.byteLength(result.content, 'utf8')
  return {
    ...toolResultMetadata(result),
    rawResultBytes: result.rawResultBytes ?? providerContextBytes,
    providerContextBytes,
    truncated: result.truncated ?? false,
    terminationReason:
      result.terminationReason ?? (result.isError === true ? 'error' : 'completed'),
    artifactRefs: result.artifactRefs ?? [],
    ...(result.diagnostics === undefined ? {} : { diagnostics: result.diagnostics }),
  }
}

function toolResultMetadata(result: ToolResult): ToolResultMessageMetadata {
  return {
    ...(result.errorCode === undefined ? {} : { errorCode: result.errorCode }),
    ...(result.rawResultBytes === undefined ? {} : { rawResultBytes: result.rawResultBytes }),
    ...(result.providerContextBytes === undefined
      ? {}
      : { providerContextBytes: result.providerContextBytes }),
    ...(result.estimatedTokens === undefined ? {} : { estimatedTokens: result.estimatedTokens }),
    ...(result.truncated === undefined ? {} : { truncated: result.truncated }),
    ...(result.terminationReason === undefined
      ? {}
      : { terminationReason: result.terminationReason }),
    ...(result.artifactRefs === undefined ? {} : { artifactRefs: result.artifactRefs }),
    ...(result.segmentRefs === undefined ? {} : { segmentRefs: result.segmentRefs }),
    ...(result.contentDigest === undefined ? {} : { contentDigest: result.contentDigest }),
    ...(result.contentSummary === undefined ? {} : { contentSummary: result.contentSummary }),
    ...(result.duplicate === undefined ? {} : { duplicate: result.duplicate }),
    ...(result.duplicateOf === undefined ? {} : { duplicateOf: result.duplicateOf }),
    ...(result.duplicateSimilarity === undefined
      ? {}
      : { duplicateSimilarity: result.duplicateSimilarity }),
  }
}

function resolveToolResultOptions(options: AgentRunOptions): ProcessToolResultOptions | undefined {
  if (
    options.resultBudget === undefined &&
    options.artifactStore === undefined &&
    options.deduplicator === undefined
  ) {
    return undefined
  }
  return {
    ...(options.resultBudget ?? {}),
    ...(options.artifactStore === undefined ? {} : { artifactStore: options.artifactStore }),
    ...(options.deduplicator === undefined ? {} : { deduplicator: options.deduplicator }),
  }
}

function optionalLimit(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined
  }
  return Math.floor(value)
}
