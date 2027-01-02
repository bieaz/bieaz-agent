import { randomUUID } from 'node:crypto'
import type { AssistantMessage, Message, ToolMessage } from '../session/index.js'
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
import {
  canonicalizeToolUrl,
  createToolRunState,
  mergeToolResultSources,
  normalizeToolSearchQuery,
  processToolResult,
  resolveRunBudget,
  ToolExecutionCancelledError,
} from '../tools/index.js'
import type {
  ProcessToolResultOptions,
  RunBudgetOverride,
  RunBudgetProfileInput,
  RunBudgetResource,
  ToolBudgetExhausted,
  ToolCall,
  ToolResult,
  ToolResultMessageMetadata,
  ToolResultObservation,
  ToolResultSource,
  ToolRuntime,
  ToolSkipReason,
} from '../tools/index.js'
import { projectContext } from '../context/projector.js'
import {
  estimateSerializedTokens,
  estimateTextTokens,
  fitTextToTokenBudget,
} from '../context/token-estimate.js'
import { resolveToolProfileBudget } from '../context/tool-profile-budget.js'
import type { ContextProjection } from '../context/projector.js'
import type { AgentEventDispatcher, AgentEventMap, ProviderContextProjection } from '../events.js'
import {
  classifyUsage,
  createContextComposition,
  createTimingBreakdown,
} from '../observability/index.js'
import type { ContextComposition, SizeEstimate, TimingSegment } from '../observability/index.js'
import type {
  RecordedToolCall,
  RunCancelReason,
  RunFinalizationTrigger,
  RunEventRecord,
  RunEvidenceSummary,
  RunMetrics,
  RunRecord,
  RunUsage,
  Session,
  SessionRecord,
} from '../session/index.js'

export const DEFAULT_SYSTEM_PROMPT = 'You are a helpful agent.'

const FINALIZATION_INSTRUCTION =
  'The run is stopping retrieval. Do not call any tools. Answer using only the evidence already gathered and explicitly state any remaining uncertainty.'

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
  readonly budgetProfile?: RunBudgetProfileInput
  readonly budgetOverride?: RunBudgetOverride
  readonly budget?: RunBudgetOverride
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
      const finalizationProviderRetry = {
        ...providerRetry,
        maxAttempts: Math.max(1, Math.min(2, providerRetry.maxAttempts)),
      }
      const resultOptions = resolveToolResultOptions(options)
      const resolvedBudget = resolveRunBudget(
        options.budgetProfile,
        options.budgetOverride,
        options.budget,
      )
      const runState = createToolRunState(resolvedBudget)
      const toolDefinitions = new Map(
        dependencies.runtime.list().map((tool) => [tool.name, tool] as const),
      )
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
      let consecutiveToolFailures = 0
      let totalUsage: LlmUsage | undefined
      const maxProviderRequests = optionalLimit(options.maxProviderRequests)
      const maxToolCalls = optionalLimit(options.maxToolCalls)
      const recordedToolCalls: RecordedToolCall[] = []
      const recordedEvents: RunEventRecord[] = []
      const seenRetrievalKeys = new Set<string>()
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

      const hasUsableEvidence = (): boolean =>
        recordedToolCalls.some(
          ({ result }) =>
            result.isError !== true &&
            result.duplicate === undefined &&
            result.terminationReason !== 'budget-exhausted' &&
            result.terminationReason !== 'error' &&
            result.terminationReason !== 'timeout',
        )

      const detectSoftBudgetTrigger = (): SoftBudgetTrigger | undefined => {
        const limits = resolvedBudget.limits
        const elapsedMs = runState.usage.elapsedMs
        if (
          limits.maxWallTimeMs > 0 &&
          elapsedMs < limits.maxWallTimeMs &&
          elapsedMs / limits.maxWallTimeMs >= 0.8
        ) {
          return 'wall-time'
        }
        const remaining = runState.remainingContext()
        if (
          limits.maxContextBytes > 0 &&
          remaining.bytes > 0 &&
          remaining.bytes / limits.maxContextBytes < 0.2
        ) {
          return 'context'
        }
        if (
          limits.maxContextTokens > 0 &&
          remaining.tokens > 0 &&
          remaining.tokens / limits.maxContextTokens < 0.2
        ) {
          return 'context'
        }
        return undefined
      }

      const isParallelSafeCall = (call: ToolCall): boolean => {
        const definition = toolDefinitions.get(call.name)
        return definition?.readOnly === true && definition?.parallelSafe === true
      }

      const executeToolCall = async (call: ToolCall): Promise<ToolCallExecutionOutcome> => {
        try {
          const execution = await dependencies.runtime.execute(call, {
            signal: runController.signal,
            ...(options.artifactStore === undefined
              ? {}
              : { artifactStore: options.artifactStore }),
            runState,
          })
          return { call, execution }
        } catch (error) {
          return { call, error }
        }
      }

      const finalizeToolResult = async (
        rawResult: ToolResult,
      ): Promise<{
        readonly result: ToolResult
        readonly budgetExhausted?: ToolBudgetExhausted
      }> => {
        const processed =
          resultOptions === undefined
            ? rawResult
            : await processToolResult(rawResult, resultOptions)
        const resultBytes = Buffer.byteLength(processed.content, 'utf8')
        const resultTokens = estimateTextTokens(processed.content)
        const reportedBudget = budgetExhaustedDetails(processed)
        if (processed.terminationReason === 'budget-exhausted' || reportedBudget !== undefined) {
          const consumed = runState.consumeContext(resultBytes, resultTokens)
          return {
            result: processed,
            ...(reportedBudget !== undefined
              ? { budgetExhausted: reportedBudget }
              : consumed.status === 'budget-exhausted'
                ? { budgetExhausted: consumed }
                : {}),
          }
        }

        const remaining = runState.remainingContext()
        if (resultBytes > remaining.bytes || resultTokens > remaining.tokens) {
          const resource: RunBudgetResource =
            resultBytes > remaining.bytes ? 'maxContextBytes' : 'maxContextTokens'
          const limit = resolvedBudget.limits[resource]
          const fitted = fitTextToTokenBudget(processed.content, {
            maxBytes: remaining.bytes,
            maxEstimatedTokens: remaining.tokens,
          })
          const content = fitted.text
          const contentBytes = fitted.bytes
          const contentTokens = fitted.estimatedTokens
          const truncated: ToolResult = {
            ...processed,
            content,
            rawResultBytes: processed.rawResultBytes ?? resultBytes,
            providerContextBytes: contentBytes,
            estimatedTokens: contentTokens,
            truncated: true,
            terminationReason: 'size-limit',
            diagnostics: {
              ...(isRecord(processed.diagnostics) ? processed.diagnostics : {}),
              contextAdmission: { resource, limit, used: limit, retainedBytes: contentBytes },
            },
          }
          // Context admission is not a terminal stop. The next request projection
          // may compact older tool results and the Provider may still answer.
          runState.consumeContext(contentBytes, contentTokens)
          return { result: truncated }
        }

        const consumed = runState.consumeContext(resultBytes, resultTokens)
        return {
          result: processed,
          ...(consumed.status === 'budget-exhausted' ? { budgetExhausted: consumed } : {}),
        }
      }

      const commitToolOutcome = async (
        executed: ToolCallExecutionOutcome,
        attemptId: string,
        startedAtMs: number,
      ): Promise<ToolBudgetExhausted | undefined> => {
        if (executed.error !== undefined) {
          if (
            executed.error instanceof ToolExecutionCancelledError ||
            runController.signal.aborted
          ) {
            const cancelReason =
              executed.error instanceof ToolExecutionCancelledError
                ? normalizeCancelReason(executed.error.cancelReason)
                : normalizeCancelReason(runController.signal.reason)
            const durationMs = Math.max(0, performance.now() - startedAtMs)
            toolDurationMs += durationMs
            await emitAndRecord('tool.cancelled', {
              ...taskFields,
              runId,
              sessionId: session.id,
              step: steps,
              attemptId,
              callId: executed.call.id,
              name: executed.call.name,
              durationMs,
              cancelReason,
            })
            throw new RunCancelledError(cancelReason)
          }
          throw executed.error
        }
        const execution = executed.execution
        if (execution === undefined) {
          throw new Error('tool execution returned no result')
        }
        const finalized = await finalizeToolResult(execution.result)
        const result = finalized.result
        if (runController.signal.aborted) {
          const cancelReason = normalizeCancelReason(runController.signal.reason)
          const durationMs = Math.max(0, performance.now() - startedAtMs)
          toolDurationMs += durationMs
          await emitAndRecord('tool.cancelled', {
            ...taskFields,
            runId,
            sessionId: session.id,
            step: steps,
            attemptId,
            callId: execution.call.id,
            name: execution.call.name,
            durationMs,
            cancelReason,
          })
          throw new RunCancelledError(cancelReason)
        }
        toolDurationMs += execution.durationMs
        recordedToolCalls.push({
          call: execution.call,
          result,
          durationMs: execution.durationMs,
        })
        session.appendMessage(toolMessage(execution.call, result))
        const skipReason = toolSkipReason(result)
        if (skipReason !== undefined) {
          const budget = budgetExhaustedDetails(result)
          await emitAndRecord('tool.skipped', {
            ...taskFields,
            runId,
            sessionId: session.id,
            step: steps,
            attemptId,
            callId: execution.call.id,
            name: execution.call.name,
            durationMs: execution.durationMs,
            reason: skipReason,
            ...toolResultObservation(result),
            ...(budget === undefined
              ? {}
              : {
                  budgetResource: budget.resource,
                  budgetLimit: budget.limit,
                  budgetUsed: budget.used,
                }),
          })
        } else {
          await emitAndRecord(result.isError === true ? 'tool.failed' : 'tool.completed', {
            ...taskFields,
            runId,
            sessionId: session.id,
            step: steps,
            attemptId,
            callId: execution.call.id,
            name: execution.call.name,
            durationMs: execution.durationMs,
            ...toolResultObservation(result),
          })
        }
        return finalized.budgetExhausted
      }

      const executeSerialCall = async (call: ToolCall, attemptId: string): Promise<void> => {
        if (maxToolCalls !== undefined && toolCalls >= maxToolCalls) {
          throw new ResourceLimitError('tool call limit reached')
        }
        toolCalls++
        await emitAndRecord('tool.called', {
          ...taskFields,
          runId,
          sessionId: session.id,
          step: steps,
          attemptId,
          callId: call.id,
          name: call.name,
        })
        const startedAtMs = performance.now()
        const executed = await executeToolCall(call)
        const budgetExhausted = await commitToolOutcome(executed, attemptId, startedAtMs)
        if (budgetExhausted !== undefined) {
          throw new RunBudgetExhaustedError(budgetExhausted)
        }
      }

      const executeParallelSegment = async (
        segment: readonly ToolCall[],
        attemptId: string,
      ): Promise<void> => {
        const available =
          maxToolCalls === undefined ? segment.length : Math.max(0, maxToolCalls - toolCalls)
        const toRun = segment.slice(0, available)
        const overflow = segment.length - toRun.length
        if (toRun.length === 0) {
          throw new ResourceLimitError('tool call limit reached')
        }
        for (const call of toRun) {
          toolCalls++
          await emitAndRecord('tool.called', {
            ...taskFields,
            runId,
            sessionId: session.id,
            step: steps,
            attemptId,
            callId: call.id,
            name: call.name,
          })
        }

        const outcomes = new Array<ToolCallExecutionOutcome | undefined>(toRun.length)
        const startedAtById = new Map<string, number>()
        let remaining = toRun.map((call, index) => ({ call, index }))
        const maxParallel = Math.max(1, resolvedBudget.limits.maxParallelReadOnlyCalls)
        while (remaining.length > 0) {
          const wave: Array<{ readonly call: ToolCall; readonly index: number }> = []
          const hosts = new Set<string>()
          const next: Array<{ readonly call: ToolCall; readonly index: number }> = []
          for (const item of remaining) {
            const host = hostKeyForCall(item.call)
            if (wave.length < maxParallel && (host === undefined || !hosts.has(host))) {
              wave.push(item)
              if (host !== undefined) {
                hosts.add(host)
              }
            } else {
              next.push(item)
            }
          }
          if (wave.length === 0) {
            const first = remaining[0]
            if (first === undefined) {
              break
            }
            wave.push(first)
            next.shift()
          }
          for (const item of wave) {
            startedAtById.set(item.call.id, performance.now())
          }
          const waveResults = await Promise.all(wave.map((item) => executeToolCall(item.call)))
          for (let waveIndex = 0; waveIndex < wave.length; waveIndex++) {
            const item = wave[waveIndex]
            const result = waveResults[waveIndex]
            if (item !== undefined && result !== undefined) {
              outcomes[item.index] = result
            }
          }
          remaining = next
        }

        let firstBudgetExhaustion: ToolBudgetExhausted | undefined
        for (let index = 0; index < outcomes.length; index++) {
          const executed = outcomes[index]
          if (executed === undefined) {
            continue
          }
          if (executed.error !== undefined) {
            if (
              executed.error instanceof ToolExecutionCancelledError ||
              runController.signal.aborted
            ) {
              const cancelReason =
                executed.error instanceof ToolExecutionCancelledError
                  ? normalizeCancelReason(executed.error.cancelReason)
                  : normalizeCancelReason(runController.signal.reason)
              for (let pendingIndex = index; pendingIndex < outcomes.length; pendingIndex++) {
                const pending = outcomes[pendingIndex]
                if (pending === undefined) {
                  continue
                }
                const startedAtMs = startedAtById.get(pending.call.id) ?? performance.now()
                const durationMs = Math.max(0, performance.now() - startedAtMs)
                toolDurationMs += durationMs
                await emitAndRecord('tool.cancelled', {
                  ...taskFields,
                  runId,
                  sessionId: session.id,
                  step: steps,
                  attemptId,
                  callId: pending.call.id,
                  name: pending.call.name,
                  durationMs,
                  cancelReason,
                })
              }
              throw new RunCancelledError(cancelReason)
            }
            throw executed.error
          }
          const startedAtMs = startedAtById.get(executed.call.id) ?? performance.now()
          const budgetExhausted = await commitToolOutcome(executed, attemptId, startedAtMs)
          firstBudgetExhaustion ??= budgetExhausted
        }
        if (firstBudgetExhaustion !== undefined) {
          throw new RunBudgetExhaustedError(firstBudgetExhaustion)
        }
        if (overflow > 0) {
          throw new ResourceLimitError('tool call limit reached')
        }
      }

      const executeToolCalls = async (
        calls: readonly ToolCall[],
        attemptId: string,
      ): Promise<void> => {
        let index = 0
        while (index < calls.length) {
          throwIfCancelled(runController.signal)
          const call = calls[index]
          if (call === undefined) {
            break
          }
          if (!isParallelSafeCall(call)) {
            index++
            await executeSerialCall(call, attemptId)
            continue
          }
          const segment: ToolCall[] = []
          while (index < calls.length) {
            const candidate = calls[index]
            if (candidate === undefined || !isParallelSafeCall(candidate)) {
              break
            }
            segment.push(candidate)
            index++
          }
          await executeParallelSegment(segment, attemptId)
        }
      }

      let finalizingWithoutTools = false
      let finalizationAttempted = false
      let finalizationRetryPending = false
      let shorterFinalization = false
      let finalizationReason: FinalizationReason | undefined
      let softBudgetTrigger: SoftBudgetTrigger | undefined
      let finalizationFailure: string | undefined
      let pendingBudgetExhaustion: ToolBudgetExhausted | undefined
      let lastContextProjection: ContextProjection | undefined
      let outcome: AgentOutcome
      try {
        await emitAndRecord('agent.started', {
          ...taskFields,
          runId,
          sessionId: session.id,
          input,
          budget: {
            profile: resolvedBudget.profile,
            limits: resolvedBudget.limits,
            toolProfile: resolveToolProfileBudget(resolvedBudget.profile),
          },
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

        while (true) {
          throwIfCancelled(runController.signal)
          if (!finalizingWithoutTools && steps >= maxSteps) {
            if (finalizationAttempted || !hasUsableEvidence()) {
              break
            }
            finalizationReason = 'max-steps-reached'
            finalizingWithoutTools = true
          }
          if (!finalizingWithoutTools && hasUsableEvidence()) {
            const trigger = detectSoftBudgetTrigger()
            if (trigger !== undefined) {
              softBudgetTrigger ??= trigger
            }
          }
          if (finalizingWithoutTools) {
            if (finalizationAttempted && !finalizationRetryPending) {
              outcome = {
                status: 'failed',
                error: finalizationTriggerMessage(
                  pendingBudgetExhaustion,
                  softBudgetTrigger,
                  'tool-free finalization was already attempted',
                ),
                errorCode: 'resource-limit',
                retryable: false,
                attempts: currentProviderAttempts,
                completionReason: 'budget-exhausted',
                partial: true,
                ...(pendingBudgetExhaustion === undefined
                  ? {
                      budgetResource: budgetResourceForSoftTrigger(
                        softBudgetTrigger,
                        resolvedBudget,
                      ),
                    }
                  : { budgetResource: pendingBudgetExhaustion.resource }),
                finalizationTrigger: 'budget-exhausted',
              }
              break
            }
            if (!finalizationAttempted) {
              finalizationAttempted = true
            }
            finalizationRetryPending = false
          }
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
          const rawMessages = finalizingWithoutTools
            ? buildFinalizationMessages({
                input,
                session,
                recordedToolCalls,
                projection: lastContextProjection,
                pendingBudget: pendingBudgetExhaustion,
                reason: finalizationReason ?? 'budget-exhausted',
                ...(softBudgetTrigger === undefined ? {} : { softBudgetTrigger }),
                steps,
                shorter: shorterFinalization,
                maxContextBytes: resolvedBudget.limits.maxContextBytes,
                maxEstimatedTokens: resolvedBudget.limits.maxContextTokens,
                profile: resolvedBudget.profile,
              })
            : appendBudgetNotice(session.messages(), runState, softBudgetTrigger)
          const requestTools = finalizingWithoutTools ? [] : dependencies.runtime.list()
          let projection: ContextProjection
          try {
            projection = projectRequestContext(
              rawMessages,
              resolvedBudget.limits.maxContextBytes,
              resolvedBudget.limits.maxContextTokens,
              resolvedBudget.profile,
            )
          } catch (error) {
            if (error instanceof RunBudgetExhaustedError) {
              if (finalizingWithoutTools && !shorterFinalization) {
                shorterFinalization = true
                finalizationRetryPending = true
                continue
              }
              if (!finalizingWithoutTools && hasUsableEvidence()) {
                pendingBudgetExhaustion ??= error.budget
                finalizationReason = 'budget-exhausted'
                finalizingWithoutTools = true
                continue
              }
            }
            throw error
          }
          if (!finalizingWithoutTools) {
            lastContextProjection = projection
            const projectedComponents = estimateMessageComponents(projection.messages)
            runState.replaceContextUsage(
              projectedComponents.toolResults.bytes,
              projectedComponents.toolResults.estimatedTokens,
            )
          }
          const request: LlmRequest = {
            messages: projection.messages,
            tools: requestTools,
          }
          const contextProjection = toProviderContextProjection(projection)
          let attemptResult: ProviderAttemptResult
          try {
            attemptResult = await requestProviderWithRetry({
              provider: dependencies.provider,
              request,
              signal: runController.signal,
              ...taskFields,
              runId,
              sessionId: session.id,
              step: steps,
              contextComposition: createContextComposition(
                estimateRequestContext(rawMessages, request),
              ),
              contextProjection,
              policy: finalizingWithoutTools ? finalizationProviderRetry : providerRetry,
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
                if (!finalizingWithoutTools) {
                  const exhausted = runState.checkBudget('maxWallTimeMs')
                  if (exhausted.status === 'budget-exhausted') {
                    throw new RunBudgetExhaustedError(exhausted)
                  }
                }
                if (maxProviderRequests !== undefined && providerRequests >= maxProviderRequests) {
                  throw new ResourceLimitError('provider request limit reached')
                }
                providerRequests++
                currentProviderAttempts++
              },
            })
          } catch (error) {
            const providerError = toProviderRequestError(error)
            if (isPotentiallyOversizedRequestError(providerError)) {
              if (finalizingWithoutTools && !shorterFinalization) {
                shorterFinalization = true
                finalizationRetryPending = true
                continue
              }
              if (!finalizingWithoutTools && hasUsableEvidence()) {
                pendingBudgetExhaustion ??= syntheticContextBudget(resolvedBudget)
                finalizationReason = 'budget-exhausted'
                finalizingWithoutTools = true
                continue
              }
            }
            throw error
          }
          const { response, attemptId } = attemptResult
          if (response.type === 'final') {
            const answer = response.content
            const message: AssistantMessage = { role: 'assistant', content: answer }
            session.appendMessage(message)
            outcome = finalizingWithoutTools
              ? {
                  status: 'completed',
                  answer,
                  partial: true,
                  completionReason: finalizationCompletionReason(
                    finalizationReason,
                    pendingBudgetExhaustion,
                  ),
                  ...(finalizationReason === 'tool-failure-limit'
                    ? { finalizationTrigger: 'tool-failure-limit' as const }
                    : finalizationReason === 'max-steps-reached' &&
                        pendingBudgetExhaustion === undefined
                      ? { finalizationTrigger: 'max-steps-reached' as const }
                      : pendingBudgetExhaustion === undefined && softBudgetTrigger === undefined
                        ? {}
                        : {
                            ...(pendingBudgetExhaustion === undefined
                              ? {
                                  budgetResource: budgetResourceForSoftTrigger(
                                    softBudgetTrigger,
                                    resolvedBudget,
                                  ),
                                }
                              : { budgetResource: pendingBudgetExhaustion.resource }),
                            finalizationTrigger: finalizationTriggerFor(finalizationReason),
                          }),
                }
              : pendingBudgetExhaustion === undefined
                ? { status: 'completed', answer }
                : {
                    status: 'completed',
                    answer,
                    partial: true,
                    completionReason: 'budget-exhausted',
                  }
            break
          }

          if (finalizingWithoutTools) {
            finalizationFailure = 'provider requested tools during tool-free finalization'
            outcome =
              pendingBudgetExhaustion === undefined && finalizationReason === 'max-steps-reached'
                ? { status: 'max-steps-reached', partial: true }
                : finalizationReason === 'tool-failure-limit'
                  ? {
                      status: 'failed',
                      error: finalizationFailure,
                      errorCode: 'resource-limit',
                      retryable: false,
                      attempts: currentProviderAttempts,
                      completionReason: 'tool-failure-limit',
                      finalizationTrigger: 'tool-failure-limit',
                      partial: true,
                    }
                  : {
                      status: 'failed',
                      error: finalizationTriggerMessage(
                        pendingBudgetExhaustion,
                        softBudgetTrigger,
                        finalizationFailure,
                      ),
                      errorCode: 'resource-limit',
                      retryable: false,
                      attempts: currentProviderAttempts,
                      completionReason: 'budget-exhausted',
                      partial: true,
                    }
            break
          }

          const newRetrievalKeys = response.toolCalls
            .map((call) => retrievalCallKey(call))
            .filter((key): key is string => key !== undefined && !seenRetrievalKeys.has(key))
          if (newRetrievalKeys.length > 0) {
            // Retrieval rounds are telemetry, not a hard resource cap. Actual searches,
            // fetches, wall time and context limits decide when a run must stop.
            runState.recordRetrievalRound()
          }

          const assistant: AssistantMessage = {
            role: 'assistant',
            content: response.content ?? '',
            toolCalls: response.toolCalls,
          }
          session.appendMessage(assistant)
          const recordedBeforeBatch = recordedToolCalls.length
          try {
            await executeToolCalls(response.toolCalls, attemptId)
          } catch (error) {
            if (error instanceof RunBudgetExhaustedError && hasUsableEvidence()) {
              pendingBudgetExhaustion = error.budget
              finalizationReason = 'budget-exhausted'
              finalizingWithoutTools = true
              continue
            }
            throw error
          }
          for (const recorded of recordedToolCalls.slice(recordedBeforeBatch)) {
            if (
              recorded.result.isError === true ||
              recorded.result.terminationReason === 'error' ||
              recorded.result.terminationReason === 'timeout' ||
              recorded.result.terminationReason === 'budget-exhausted'
            ) {
              consecutiveToolFailures++
            } else if (recorded.result.duplicate !== undefined) {
              // Duplicate/skipped results are neutral: they neither count as a
              // fresh failure nor reset the consecutive failure streak.
            } else {
              consecutiveToolFailures = 0
            }
          }
          if (consecutiveToolFailures >= MAX_CONSECUTIVE_TOOL_FAILURES) {
            finalizationReason = 'tool-failure-limit'
            finalizingWithoutTools = true
          }
          for (const key of newRetrievalKeys) {
            seenRetrievalKeys.add(key)
          }
          await emitCheckpoint('tool-batch')
          if (finalizingWithoutTools) {
            continue
          }
        }
        throwIfCancelled(runController.signal)
        outcome ??= { status: 'max-steps-reached' }
      } catch (error) {
        if (runController.signal.aborted) {
          outcome = {
            status: 'cancelled',
            cancelReason: normalizeCancelReason(runController.signal.reason),
          }
        } else if (error instanceof RunBudgetExhaustedError) {
          if (
            pendingBudgetExhaustion === undefined &&
            finalizationReason === 'max-steps-reached' &&
            finalizationAttempted
          ) {
            finalizationFailure = `final synthesis failed: ${error.message}`
            outcome = { status: 'max-steps-reached', partial: true }
          } else {
            const budget = pendingBudgetExhaustion ?? error.budget
            outcome = {
              status: 'failed',
              error: budgetExhaustionMessage(budget),
              errorCode: 'resource-limit',
              retryable: false,
              attempts: currentProviderAttempts,
              completionReason: 'budget-exhausted',
              budgetResource: budget.resource,
              finalizationTrigger: 'budget-exhausted',
              ...(pendingBudgetExhaustion === undefined && !finalizationAttempted
                ? {}
                : { partial: true }),
            }
          }
        } else if (error instanceof ResourceLimitError) {
          outcome = {
            status: 'failed',
            error: error.message,
            errorCode: 'resource-limit',
            retryable: false,
            attempts: currentProviderAttempts,
          }
        } else if (
          finalizationAttempted &&
          (pendingBudgetExhaustion !== undefined ||
            finalizationReason === 'budget-exhausted' ||
            finalizationReason === 'tool-failure-limit')
        ) {
          const providerError = toProviderRequestError(error)
          finalizationFailure = `final synthesis failed: ${providerError.message}`
          outcome = {
            status: 'failed',
            error:
              finalizationReason === 'tool-failure-limit'
                ? finalizationFailure
                : finalizationTriggerMessage(
                    pendingBudgetExhaustion,
                    softBudgetTrigger,
                    finalizationFailure,
                  ),
            errorCode: 'resource-limit',
            retryable: false,
            attempts: currentProviderAttempts,
            completionReason:
              finalizationReason === 'tool-failure-limit'
                ? 'tool-failure-limit'
                : 'budget-exhausted',
            partial: true,
            ...(finalizationReason === 'tool-failure-limit'
              ? { finalizationTrigger: 'tool-failure-limit' as const }
              : {
                  ...(pendingBudgetExhaustion === undefined
                    ? {
                        budgetResource: budgetResourceForSoftTrigger(
                          softBudgetTrigger,
                          resolvedBudget,
                        ),
                      }
                    : { budgetResource: pendingBudgetExhaustion.resource }),
                  finalizationTrigger: 'budget-exhausted' as const,
                }),
          }
        } else if (finalizationReason === 'max-steps-reached' && finalizationAttempted) {
          const providerError = toProviderRequestError(error)
          finalizationFailure = `final synthesis failed: ${providerError.message}`
          outcome = { status: 'max-steps-reached', partial: true }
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
      const evidence = buildRunEvidence(
        recordedToolCalls,
        lastContextProjection,
        pendingBudgetExhaustion,
        softBudgetTrigger,
        finalizationReason,
        steps,
        finalizationFailure,
      )
      let result: AgentRunResult
      if (outcome.status === 'completed') {
        await emitAndRecord('agent.completed', {
          ...taskFields,
          runId,
          sessionId: session.id,
          steps,
          answer: outcome.answer,
          ...(outcome.partial === true
            ? {
                partial: true,
                completionReason: outcome.completionReason ?? 'budget-exhausted',
              }
            : {}),
          ...(evidence === undefined ? {} : { evidence }),
        })
        result = {
          ...taskFields,
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'completed',
          completionReason: outcome.completionReason ?? 'completed',
          ...(outcome.partial === true ? { partial: true } : {}),
          ...(outcome.budgetResource === undefined
            ? {}
            : { budgetResource: outcome.budgetResource }),
          ...(outcome.finalizationTrigger === undefined
            ? {}
            : { finalizationTrigger: outcome.finalizationTrigger }),
          ...(evidence === undefined ? {} : { evidence }),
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
          ...(outcome.partial === true
            ? {
                partial: true,
                completionReason: outcome.completionReason ?? 'budget-exhausted',
              }
            : {}),
          ...(evidence === undefined ? {} : { evidence }),
        })
        result = {
          ...taskFields,
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'failed',
          completionReason: outcome.completionReason ?? 'failed',
          ...(outcome.partial === true ? { partial: true } : {}),
          ...(outcome.budgetResource === undefined
            ? {}
            : { budgetResource: outcome.budgetResource }),
          ...(outcome.finalizationTrigger === undefined
            ? {}
            : { finalizationTrigger: outcome.finalizationTrigger }),
          ...(evidence === undefined ? {} : { evidence }),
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
          completionReason: 'max-steps-reached',
          ...(outcome.partial === true ? { partial: true } : {}),
          ...(evidence === undefined ? {} : { evidence }),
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
          completionReason: 'cancelled',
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
      runState.dispose()
      return result
    },
  }
}

type AgentOutcome =
  | {
      readonly status: 'completed'
      readonly answer: string
      readonly partial?: boolean
      readonly completionReason?:
        'completed' | 'budget-exhausted' | 'max-steps-reached' | 'tool-failure-limit'
      readonly budgetResource?: RunBudgetResource | undefined
      readonly finalizationTrigger?: RunFinalizationTrigger | undefined
    }
  | {
      readonly status: 'failed'
      readonly error: string
      readonly errorCode: AgentErrorCode
      readonly retryable: boolean
      readonly attempts: number
      readonly completionReason?: 'failed' | 'budget-exhausted' | 'tool-failure-limit'
      readonly partial?: boolean
      readonly budgetResource?: RunBudgetResource | undefined
      readonly finalizationTrigger?: RunFinalizationTrigger | undefined
    }
  | { readonly status: 'max-steps-reached'; readonly partial?: true }
  | { readonly status: 'cancelled'; readonly cancelReason: RunCancelReason }

type FinalizationReason = 'budget-exhausted' | 'max-steps-reached' | 'tool-failure-limit'
type SoftBudgetTrigger = 'wall-time' | 'context'

interface ToolCallExecutionOutcome {
  readonly call: ToolCall
  readonly execution?: import('../tools/index.js').ToolExecution
  readonly error?: unknown
}

class RunBudgetExhaustedError extends Error {
  constructor(readonly budget: ToolBudgetExhausted) {
    super(budgetExhaustionMessage(budget))
    this.name = 'RunBudgetExhaustedError'
  }
}

const RETRIEVAL_TOOL_NAMES = new Set(['websearch', 'fetch_page', 'crawl_site'])
const MAX_CONSECUTIVE_TOOL_FAILURES = 3

function isRetrievalToolName(name: string): boolean {
  return RETRIEVAL_TOOL_NAMES.has(name)
}

function retrievalCallKey(call: ToolCall): string | undefined {
  if (!isRetrievalToolName(call.name)) {
    return undefined
  }
  if (call.name === 'websearch' && typeof call.arguments.query === 'string') {
    return `query:${normalizeToolSearchQuery(call.arguments.query)}`
  }
  if (typeof call.arguments.url === 'string') {
    return `url:${canonicalizeToolUrl(call.arguments.url)}`
  }
  if (typeof call.arguments.snapshotId === 'string') {
    return `snapshot:${call.arguments.snapshotId}`
  }
  return `tool:${call.name}:${JSON.stringify(call.arguments)}`
}

function finalizationTriggerMessage(
  pendingBudget: ToolBudgetExhausted | undefined,
  softBudgetTrigger: SoftBudgetTrigger | undefined,
  fallback: string,
): string {
  if (pendingBudget !== undefined) {
    return `${budgetExhaustionMessage(pendingBudget)}; ${fallback}`
  }
  if (softBudgetTrigger !== undefined) {
    return `${softBudgetTriggerPhrase(softBudgetTrigger)}; ${fallback}`
  }
  return fallback
}

function softBudgetUncertainty(trigger: SoftBudgetTrigger): string {
  const phrase = softBudgetTriggerPhrase(trigger)
  return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}; the answer may be incomplete.`
}

function softBudgetTriggerPhrase(trigger: SoftBudgetTrigger): string {
  return trigger === 'wall-time'
    ? 'retrieval stopped after using most of the run wall-time budget'
    : 'retrieval stopped with less than 20% of the context budget remaining'
}

function finalizationCompletionReason(
  reason: FinalizationReason | undefined,
  pendingBudget: ToolBudgetExhausted | undefined,
): 'budget-exhausted' | 'max-steps-reached' | 'tool-failure-limit' {
  if (reason === 'tool-failure-limit') return 'tool-failure-limit'
  if (reason === 'max-steps-reached' && pendingBudget === undefined) return 'max-steps-reached'
  return 'budget-exhausted'
}

function finalizationTriggerFor(reason: FinalizationReason | undefined): RunFinalizationTrigger {
  return reason === 'tool-failure-limit' ? 'tool-failure-limit' : 'budget-exhausted'
}

function budgetResourceForSoftTrigger(
  trigger: SoftBudgetTrigger | undefined,
  resolvedBudget: ReturnType<typeof resolveRunBudget>,
): RunBudgetResource | undefined {
  if (trigger === 'wall-time') return 'maxWallTimeMs'
  if (trigger === 'context') {
    return resolvedBudget.limits.maxContextTokens * 4 < resolvedBudget.limits.maxContextBytes
      ? 'maxContextTokens'
      : 'maxContextBytes'
  }
  return undefined
}

function budgetExhaustionMessage(budget: ToolBudgetExhausted): string {
  return `run budget exhausted: ${budget.resource} (limit ${budget.limit}, used ${budget.used})`
}

function syntheticContextBudget(
  resolvedBudget: ReturnType<typeof resolveRunBudget>,
): ToolBudgetExhausted {
  const resource: RunBudgetResource =
    resolvedBudget.limits.maxContextTokens * 4 < resolvedBudget.limits.maxContextBytes
      ? 'maxContextTokens'
      : 'maxContextBytes'
  const limit = resolvedBudget.limits[resource]
  return { status: 'budget-exhausted', resource, limit, used: limit }
}

function isPotentiallyOversizedRequestError(error: ProviderRequestError): boolean {
  if (error.httpStatus === 413) {
    return true
  }
  if (error.code === 'invalid-request' && (error.httpStatus === 400 || error.httpStatus === 422)) {
    return true
  }
  return /(?:context (?:window|length|limit)|too many tokens|request too (?:large|long)|maximum.*(?:tokens?|length)|reduce.*(?:tokens?|length))/iu.test(
    error.message,
  )
}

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
  readonly contextProjection: ProviderContextProjection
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
    contextProjection,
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
      contextProjection,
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

function appendBudgetNotice(
  messages: readonly Message[],
  runState: ReturnType<typeof createToolRunState>,
  trigger: SoftBudgetTrigger | undefined,
): readonly Message[] {
  if (trigger === undefined) return messages
  const remaining = runState.remainingSummary()
  return [
    ...messages,
    {
      role: 'system',
      content: `Budget pressure (${trigger}): remaining searches=${remaining.searches}, fetches=${remaining.fetches}, wallTimeMs=${Math.floor(remaining.wallTimeMs)}, contextBytes=${remaining.contextBytes}, contextTokens=${remaining.contextTokens}.`,
    },
  ]
}

function projectRequestContext(
  messages: readonly Message[],
  maxBytes: number,
  maxEstimatedTokens: number,
  profile: 'balanced' | 'high-recall',
): ContextProjection {
  try {
    return projectContext(messages, {
      maxBytes,
      maxEstimatedTokens,
      profile,
    })
  } catch (error) {
    if (error instanceof RangeError) {
      const resource: RunBudgetResource =
        maxEstimatedTokens * 4 < maxBytes ? 'maxContextTokens' : 'maxContextBytes'
      const limit = resource === 'maxContextTokens' ? maxEstimatedTokens : maxBytes
      throw new RunBudgetExhaustedError({
        status: 'budget-exhausted',
        resource,
        limit,
        used: limit,
      })
    }
    throw error
  }
}

function toProviderContextProjection(projection: ContextProjection): ProviderContextProjection {
  return {
    profile: projection.contextComposition.profile,
    beforeBytes: projection.contextComposition.beforeBytes,
    afterBytes: projection.contextComposition.afterBytes,
    estimatedTokens: projection.contextComposition.estimatedTokens,
    omittedMessages: projection.contextComposition.omittedMessages,
    omittedToolCalls: projection.contextComposition.omittedToolCalls,
    omittedSegments: projection.contextComposition.omittedSegments,
    artifacts: projection.artifacts,
    segments: projection.segments,
  }
}

function estimateRequestContext(
  rawMessages: readonly Message[],
  projectedRequest: LlmRequest,
): {
  readonly systemPrompt: SizeEstimate
  readonly messages: SizeEstimate
  readonly toolSchema: SizeEstimate
  readonly toolResults: SizeEstimate
  readonly projected: SizeEstimate
} {
  const raw = estimateMessageComponents(rawMessages)
  const projected = estimateMessageComponents(projectedRequest.messages)
  const toolSchema = estimateSize(projectedRequest.tools)
  return {
    systemPrompt: raw.systemPrompt,
    messages: raw.messages,
    toolSchema,
    toolResults: raw.toolResults,
    projected: addSizeEstimates(
      addSizeEstimates(projected.systemPrompt, projected.messages),
      addSizeEstimates(projected.toolResults, toolSchema),
    ),
  }
}

function estimateMessageComponents(messages: readonly Message[]): {
  readonly systemPrompt: SizeEstimate
  readonly messages: SizeEstimate
  readonly toolResults: SizeEstimate
} {
  const systemPrompt = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n')
  const nonToolMessages = messages.filter(
    (message) => message.role !== 'system' && message.role !== 'tool',
  )
  const toolResults = messages.filter((message) => message.role === 'tool')
  return {
    systemPrompt: estimateSize(systemPrompt),
    messages: estimateSize(nonToolMessages),
    toolResults: estimateSize(toolResults),
  }
}

function addSizeEstimates(left: SizeEstimate, right: SizeEstimate): SizeEstimate {
  return {
    bytes: left.bytes + right.bytes,
    estimatedTokens: left.estimatedTokens + right.estimatedTokens,
  }
}

function estimateSize(value: unknown): SizeEstimate {
  if (Array.isArray(value) && value.length === 0) {
    return { bytes: 0, estimatedTokens: 0 }
  }
  const serialized = JSON.stringify(value) ?? ''
  return {
    bytes: Buffer.byteLength(serialized, 'utf8'),
    estimatedTokens: estimateSerializedTokens(value),
  }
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

function buildRunEvidence(
  recordedToolCalls: readonly RecordedToolCall[],
  projection: ContextProjection | undefined,
  pendingBudget: ToolBudgetExhausted | undefined,
  softBudgetTrigger: SoftBudgetTrigger | undefined,
  finalizationReason: FinalizationReason | undefined,
  steps: number,
  finalizationFailure: string | undefined,
): RunEvidenceSummary | undefined {
  const sources = collectEvidenceSources(recordedToolCalls)
  const omitted = {
    toolCalls: projection?.contextComposition.omittedToolCalls ?? 0,
    segments: projection?.contextComposition.omittedSegments ?? 0,
    bytes:
      projection === undefined
        ? 0
        : Math.max(
            0,
            projection.contextComposition.beforeBytes - projection.contextComposition.afterBytes,
          ),
  }
  let uncertainty =
    pendingBudget !== undefined
      ? `Retrieval stopped after ${pendingBudget.resource}; the answer may be incomplete.`
      : softBudgetTrigger === undefined
        ? undefined
        : softBudgetUncertainty(softBudgetTrigger)
  if (finalizationReason === 'max-steps-reached') {
    uncertainty = `Run reached max steps (${steps}); the answer may be incomplete.`
  } else if (finalizationReason === 'tool-failure-limit') {
    uncertainty = 'Run stopped after repeated tool failures; the answer may be incomplete.'
  }
  if (finalizationFailure !== undefined) {
    uncertainty =
      uncertainty === undefined ? finalizationFailure : `${uncertainty} ${finalizationFailure}.`
  }
  if (
    sources.length === 0 &&
    omitted.toolCalls === 0 &&
    omitted.segments === 0 &&
    omitted.bytes === 0 &&
    uncertainty === undefined
  ) {
    return undefined
  }
  return {
    sources,
    omitted,
    ...(uncertainty === undefined ? {} : { uncertainty }),
  }
}

function collectEvidenceSources(
  recordedToolCalls: readonly RecordedToolCall[],
): readonly ToolResultSource[] {
  const candidates: ToolResultSource[] = []

  for (const recorded of recordedToolCalls) {
    for (const source of recorded.result.sources ?? []) {
      candidates.push(source)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(recorded.result.content)
    } catch {
      continue
    }
    if (!isRecord(parsed)) {
      continue
    }

    if (Array.isArray(parsed.sources)) {
      for (const source of parsed.sources) {
        if (!isRecord(source)) continue
        const normalized = sourceFromRecord(source, recorded.call.id)
        if (normalized !== undefined) candidates.push(normalized)
      }
    }
    if (Array.isArray(parsed.results)) {
      for (const result of parsed.results) {
        if (!isRecord(result)) continue
        const normalized = sourceFromRecord(result, recorded.call.id)
        if (normalized !== undefined) candidates.push(normalized)
      }
    }

    const requestUrl =
      typeof recorded.call.arguments.url === 'string'
        ? readOptionalString(recorded.call.arguments.url)
        : undefined
    const finalUrl = readOptionalString(parsed.finalUrl)
    const redirectChain = readStringList(parsed.redirects) ?? readStringList(parsed.redirectChain)
    const contentDigest =
      readOptionalString(parsed.contentDigest) ?? readOptionalString(recorded.result.contentDigest)
    if (
      recorded.call.name === 'fetch_page' ||
      finalUrl !== undefined ||
      (redirectChain !== undefined && redirectChain.length > 0)
    ) {
      const fetchSource = sourceFromRecord(
        {
          ...(requestUrl === undefined ? {} : { url: requestUrl }),
          ...(finalUrl === undefined ? {} : { finalUrl }),
          ...(readOptionalString(parsed.canonicalUrl) === undefined
            ? {}
            : { canonicalUrl: readOptionalString(parsed.canonicalUrl) }),
          ...(redirectChain === undefined ? {} : { redirectChain }),
          ...(contentDigest === undefined ? {} : { contentDigest }),
          ...(readOptionalString(parsed.title) === undefined
            ? {}
            : { title: readOptionalString(parsed.title) }),
          ...(readOptionalString(parsed.domain) === undefined
            ? {}
            : { domain: readOptionalString(parsed.domain) }),
          ...(readOptionalString(parsed.publishedAt) === undefined
            ? {}
            : { publishedAt: readOptionalString(parsed.publishedAt) }),
          ...(readOptionalString(parsed.updatedAt) === undefined
            ? {}
            : { updatedAt: readOptionalString(parsed.updatedAt) }),
        },
        recorded.call.id,
      )
      if (fetchSource !== undefined) {
        candidates.push(fetchSource)
      }
    }
  }

  return mergeToolResultSources(candidates)
}

interface BuildFinalizationMessagesInput {
  readonly input: string
  readonly session: Session
  readonly recordedToolCalls: readonly RecordedToolCall[]
  readonly projection: ContextProjection | undefined
  readonly pendingBudget: ToolBudgetExhausted | undefined
  readonly softBudgetTrigger?: SoftBudgetTrigger
  readonly reason: FinalizationReason
  readonly steps: number
  readonly shorter: boolean
  readonly maxContextBytes: number
  readonly maxEstimatedTokens: number
  readonly profile: 'balanced' | 'high-recall'
}

function buildFinalizationMessages(input: BuildFinalizationMessagesInput): readonly Message[] {
  const question = fitFinalizationText(input.input, input.shorter ? 160 : 320)
  const uncertainty =
    input.reason === 'max-steps-reached'
      ? `Run reached max steps (${input.steps}); the answer may be incomplete.`
      : input.reason === 'tool-failure-limit'
        ? 'Run stopped after repeated tool failures; the answer may be incomplete.'
        : input.pendingBudget !== undefined
          ? `Retrieval stopped after ${input.pendingBudget.resource}; the answer may be incomplete.`
          : input.softBudgetTrigger !== undefined
            ? softBudgetUncertainty(input.softBudgetTrigger)
            : 'Retrieval stopped before the answer was complete.'

  const projectedMessages = (() => {
    try {
      return projectContext(input.session.messages(), {
        maxBytes: input.shorter
          ? Math.max(1, Math.floor(input.maxContextBytes / 4))
          : input.maxContextBytes,
        maxEstimatedTokens: input.shorter
          ? Math.max(1, Math.floor(input.maxEstimatedTokens / 4))
          : input.maxEstimatedTokens,
        profile: input.profile,
      }).messages
    } catch {
      return undefined
    }
  })()

  if (
    projectedMessages !== undefined &&
    projectedMessages.some((message) => message.role === 'user')
  ) {
    return [
      { role: 'system', content: FINALIZATION_INSTRUCTION },
      ...projectedMessages.filter((message) => message.role !== 'system'),
      {
        role: 'user',
        content: `Question: ${question.length === 0 ? '(not available)' : question}\nUncertainty: ${uncertainty}`,
      },
    ]
  }

  const maxSummaryBytes = input.shorter ? 700 : 2_400
  const progress = collectFinalizationProgress(
    input.session,
    input.recordedToolCalls,
    input.shorter ? 180 : 420,
  )
  const sources = collectFinalizationSources(input.recordedToolCalls, input.shorter ? 3 : 6)
  const recoveryRefs = collectFinalizationRecoveryRefs(
    input.recordedToolCalls,
    input.projection,
    input.shorter ? 4 : 8,
  )
  const sections = [
    `Question: ${question.length === 0 ? '(not available)' : question}`,
    ...(progress === undefined ? [] : [`Recent progress: ${progress}`]),
    ...(sources.length === 0
      ? []
      : [`Sources:\n${sources.map((source) => `- ${source}`).join('\n')}`]),
    ...(recoveryRefs.length === 0
      ? []
      : [`Recovery:\n${recoveryRefs.map((ref) => `- ${ref}`).join('\n')}`]),
    `Uncertainty: ${uncertainty}`,
  ]
  const summary = fitTextToTokenBudget(sections.join('\n'), { maxBytes: maxSummaryBytes }).text
  return [
    { role: 'system', content: FINALIZATION_INSTRUCTION },
    { role: 'user', content: summary },
  ]
}

function collectFinalizationProgress(
  session: Session,
  recordedToolCalls: readonly RecordedToolCall[],
  maxBytes: number,
): string | undefined {
  const messages = session.messages()
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role !== 'assistant') {
      continue
    }
    const content = fitFinalizationText(message.content, maxBytes)
    if (content.length > 0) {
      return `Assistant: ${content}`
    }
  }

  const lastUsable = [...recordedToolCalls]
    .reverse()
    .find(({ result }) => isUsableFinalizationResult(result))
  if (lastUsable === undefined) {
    return undefined
  }
  const summary =
    lastUsable.result.contentSummary ?? fitFinalizationText(lastUsable.result.content, maxBytes)
  return `${lastUsable.call.name}: ${fitFinalizationText(summary, maxBytes)}`
}

function collectFinalizationSources(
  recordedToolCalls: readonly RecordedToolCall[],
  limit: number,
): readonly string[] {
  const lines: string[] = []
  for (const source of collectEvidenceSources(recordedToolCalls).slice(0, limit)) {
    const url = source.canonicalUrl ?? source.finalUrl ?? source.url ?? source.sourceId
    const title = source.title === undefined ? '' : `${source.title} | `
    lines.push(fitFinalizationText(`${title}${url}`, 180))
  }
  return [...new Set(lines)]
}

function collectFinalizationRecoveryRefs(
  recordedToolCalls: readonly RecordedToolCall[],
  projection: ContextProjection | undefined,
  limit: number,
): readonly string[] {
  const refs: string[] = []
  const add = (value: unknown): void => {
    const ref = readOptionalString(value)
    if (ref !== undefined) {
      refs.push(ref)
    }
  }

  for (const recorded of recordedToolCalls) {
    for (const ref of recorded.result.artifactRefs ?? []) {
      add(ref)
    }
    for (const ref of recorded.result.segmentRefs ?? []) {
      add(ref)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(recorded.result.content)
    } catch {
      parsed = undefined
    }
    if (isRecord(parsed)) {
      add(parsed.artifactRef)
      add(parsed.recoveryRef)
      add(parsed.nextRecoveryRef)
      const snapshotId = readOptionalString(parsed.snapshotId)
      if (snapshotId !== undefined && readOptionalString(parsed.recoveryRef) === undefined) {
        refs.push(`snapshot:${snapshotId}#index`)
      }
    }
    if (isRecord(recorded.result.diagnostics)) {
      add(recorded.result.diagnostics.recoveryRef)
    }
  }
  for (const artifact of projection?.artifacts ?? []) {
    add(artifact.artifactId)
  }
  for (const segment of projection?.segments ?? []) {
    add(segment.ref)
  }
  return [...new Set(refs)].slice(-limit).map((ref) => fitFinalizationText(ref, 160))
}

function isUsableFinalizationResult(result: ToolResult): boolean {
  return (
    result.isError !== true &&
    result.terminationReason !== 'budget-exhausted' &&
    result.terminationReason !== 'error' &&
    result.terminationReason !== 'timeout'
  )
}

function fitFinalizationText(value: string, maxBytes: number): string {
  return fitTextToTokenBudget(value.replace(/\s+/gu, ' ').trim(), { maxBytes }).text
}

function sourceFromRecord(
  candidate: Record<string, unknown>,
  fallbackId: string,
): ToolResultSource | undefined {
  const url =
    readOptionalString(candidate.url) ??
    readOptionalString(candidate.link) ??
    readOptionalString(candidate.href)
  const finalUrl = readOptionalString(candidate.finalUrl)
  const canonicalUrl = readOptionalString(candidate.canonicalUrl)
  const contentDigest = readOptionalString(candidate.contentDigest)
  const identityUrl = canonicalizeToolUrl(canonicalUrl ?? finalUrl ?? url ?? '')
  const sourceId =
    readOptionalString(candidate.sourceId) ??
    (identityUrl.length > 0 ? identityUrl : undefined) ??
    contentDigest
  if (sourceId === undefined) {
    return undefined
  }

  const redirectChain =
    readStringList(candidate.redirectChain) ?? readStringList(candidate.redirects)
  const title = readOptionalString(candidate.title) ?? readOptionalString(candidate.name)
  const domain = readOptionalString(candidate.domain)
  const publishedAt = readOptionalString(candidate.publishedAt)
  const updatedAt = readOptionalString(candidate.updatedAt)
  const snippet = readOptionalString(candidate.snippet)
  const provider = readOptionalString(candidate.provider)
  const score = readOptionalNumber(candidate.rankingScore) ?? readOptionalNumber(candidate.score)
  const rank = readOptionalNumber(candidate.rank)

  return {
    sourceId: sourceId || fallbackId,
    ...(title === undefined ? {} : { title }),
    ...(url === undefined ? {} : { url }),
    ...(finalUrl === undefined ? {} : { finalUrl }),
    ...(canonicalUrl === undefined ? {} : { canonicalUrl }),
    ...(redirectChain === undefined || redirectChain.length === 0 ? {} : { redirectChain }),
    ...(contentDigest === undefined ? {} : { contentDigest }),
    ...(domain === undefined ? {} : { domain }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(snippet === undefined ? {} : { snippet }),
    ...(provider === undefined ? {} : { provider }),
    ...(score === undefined ? {} : { score }),
    ...(rank === undefined ? {} : { rank }),
  }
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function readOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function readStringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const values = value
    .map((item) => readOptionalString(item))
    .filter((item): item is string => item !== undefined)
  return values.length === 0 ? undefined : values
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

function hostKeyForCall(call: ToolCall): string | undefined {
  const rawUrl = call.arguments.url
  if (typeof rawUrl !== 'string') {
    return undefined
  }
  try {
    return new URL(rawUrl).host.toLowerCase()
  } catch {
    return undefined
  }
}

function toolSkipReason(result: ToolResult): ToolSkipReason | undefined {
  if (result.duplicate === 'exact') {
    return 'duplicate'
  }
  if (result.duplicate === 'near') {
    return 'near-duplicate'
  }
  if (result.terminationReason === 'budget-exhausted') {
    return 'budget-exhausted'
  }
  return undefined
}

function budgetExhaustedDetails(result: ToolResult): ToolBudgetExhausted | undefined {
  if (!isRecord(result.diagnostics)) {
    return undefined
  }
  const nested = result.diagnostics.budgetExhausted
  if (!isRecord(nested)) {
    return undefined
  }
  const resource = nested.resource
  const limit = nested.limit
  const used = nested.used
  if (
    !isRunBudgetResource(resource) ||
    typeof limit !== 'number' ||
    !Number.isFinite(limit) ||
    typeof used !== 'number' ||
    !Number.isFinite(used)
  ) {
    return undefined
  }
  return {
    status: 'budget-exhausted',
    resource,
    limit,
    used,
  }
}

function isRunBudgetResource(value: unknown): value is RunBudgetResource {
  return (
    value === 'maxSearches' ||
    value === 'maxFetches' ||
    value === 'maxRedirects' ||
    value === 'maxContextBytes' ||
    value === 'maxContextTokens' ||
    value === 'maxRetrievalRounds' ||
    value === 'maxWallTimeMs'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
