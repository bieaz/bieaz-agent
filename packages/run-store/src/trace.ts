import {
  classifyUsage,
  createRecallObservation,
  createTimingBreakdown,
  TRACE_SCHEMA_VERSION,
} from '@crawler-agent/core/index.js'
import type {
  AgentRunResult,
  ContextComposition,
  RecallObservation,
  RecallStage,
  RunBudgetLimits,
  RunBudgetProfileName,
  RunEventRecord,
  SessionRecord,
  TimingBreakdown,
  UsageObservation,
} from '@crawler-agent/core/index.js'
import type {
  RunTrace,
  RunTraceBudget,
  RunTraceProviderAttempt,
  RunTraceSource,
  RunTraceStep,
  RunTraceToolCall,
} from './types.js'

const authoritativeSources = ['session.jsonl', 'events.jsonl', 'result.json'] as const
const notReportedUsage: UsageObservation = {
  status: 'not-reported',
  reason: 'provider-omitted',
}

interface MutableProviderAttempt {
  readonly step: number
  readonly attempt: number
  readonly attemptId: string
  status: RunTraceProviderAttempt['status']
  readonly maxAttempts?: number
  contextComposition?: ContextComposition
  timingBreakdown?: TimingBreakdown
  usage: UsageObservation
  errorCode?: string
  retryable?: boolean
  httpStatus?: number
  retryAfterMs?: number
}

interface MutableToolCall {
  readonly step: number
  readonly attemptId: string
  readonly callId: string
  readonly name: string
  status: RunTraceToolCall['status']
  durationMs?: number
  rawResultBytes?: number
  providerContextBytes?: number
  estimatedTokens?: number
  truncated?: boolean
  terminationReason?: string
  skipReason?: string
  artifactRefs: readonly string[]
  contentDigest?: string
  contentSummary?: string
  duplicate?: 'exact' | 'near'
  duplicateOf?: string
  duplicateSimilarity?: number
  sourceIds: string[]
  diagnostics?: unknown
}

export interface CreateRunTraceInput {
  readonly runId: string
  readonly sessionRecords: readonly SessionRecord[]
  readonly result: AgentRunResult
}

export function createRunTrace(input: CreateRunTraceInput): RunTrace {
  const events = input.result.events ?? []
  const attempts = new Map<string, MutableProviderAttempt>()
  const attemptOrder: string[] = []
  const tools = new Map<string, MutableToolCall>()
  const toolOrder: string[] = []
  const timingByStage = new Map<string, number>()
  let budget: RunTraceBudget | undefined

  for (const event of events) {
    const payload = asRecord(event.payload)
    if (payload === undefined) {
      continue
    }

    if (event.type === 'agent.started') {
      const parsed = parseRunBudget(payload.budget)
      if (parsed !== undefined) {
        budget = parsed
      }
      continue
    }

    if (event.type === 'provider.attempt.started') {
      const attempt = providerAttempt(payload, attempts, attemptOrder)
      if (attempt !== undefined) {
        attempt.status = 'started'
        const contextComposition = parseContextComposition(payload.contextComposition)
        if (contextComposition !== undefined) {
          attempt.contextComposition = contextComposition
        }
      }
      continue
    }

    if (event.type === 'provider.attempt.usage') {
      const attempt = providerAttempt(payload, attempts, attemptOrder)
      const usage = parseUsageObservation(payload.usage)
      if (attempt !== undefined && usage !== undefined) {
        attempt.usage = usage
      }
      continue
    }

    if (event.type === 'provider.attempt.completed' || event.type === 'provider.attempt.failed') {
      const attempt = providerAttempt(payload, attempts, attemptOrder)
      if (attempt === undefined) {
        continue
      }
      attempt.status = event.type === 'provider.attempt.completed' ? 'completed' : 'failed'
      const usage = parseUsageObservation(payload.usage)
      if (usage !== undefined) {
        attempt.usage = usage
      }
      const timingBreakdown = parseTimingBreakdown(payload.timingBreakdown)
      if (timingBreakdown !== undefined) {
        attempt.timingBreakdown = timingBreakdown
        addTimingStages(timingByStage, timingBreakdown.stages)
      }
      const errorCode = stringValue(payload.errorCode)
      const retryable = booleanValue(payload.retryable)
      const httpStatus = integerValue(payload.httpStatus)
      const retryAfterMs = integerValue(payload.retryAfterMs)
      if (errorCode !== undefined) attempt.errorCode = errorCode
      if (retryable !== undefined) attempt.retryable = retryable
      if (httpStatus !== undefined) attempt.httpStatus = httpStatus
      if (retryAfterMs !== undefined) attempt.retryAfterMs = retryAfterMs
      continue
    }

    if (event.type === 'provider.retry.scheduled') {
      const retryDelayMs = finiteNumber(payload.retryDelayMs)
      if (retryDelayMs !== undefined) {
        addTimingStage(timingByStage, 'retry-wait', retryDelayMs)
      }
      continue
    }

    if (
      event.type === 'tool.called' ||
      event.type === 'tool.completed' ||
      event.type === 'tool.failed' ||
      event.type === 'tool.cancelled' ||
      event.type === 'tool.skipped'
    ) {
      const tool = toolCall(payload, tools, toolOrder)
      if (tool === undefined) {
        continue
      }
      if (event.type === 'tool.called') {
        tool.status = 'started'
        continue
      }
      tool.status =
        event.type === 'tool.completed'
          ? 'completed'
          : event.type === 'tool.failed'
            ? 'failed'
            : event.type === 'tool.skipped'
              ? 'skipped'
              : 'cancelled'
      const durationMs = finiteNumber(payload.durationMs)
      const rawResultBytes = integerValue(payload.rawResultBytes)
      const providerContextBytes = integerValue(payload.providerContextBytes)
      const estimatedTokens = integerValue(payload.estimatedTokens)
      const truncated = booleanValue(payload.truncated)
      const terminationReason = stringValue(payload.terminationReason)
      const skipReason = event.type === 'tool.skipped' ? stringValue(payload.reason) : undefined
      const contentDigest = stringValue(payload.contentDigest)
      const contentSummary =
        typeof payload.contentSummary === 'string' ? payload.contentSummary : undefined
      const duplicate = stringValue(payload.duplicate)
      const duplicateOf = stringValue(payload.duplicateOf)
      const duplicateSimilarity = finiteNumber(payload.duplicateSimilarity)
      if (durationMs !== undefined) tool.durationMs = durationMs
      if (rawResultBytes !== undefined) tool.rawResultBytes = rawResultBytes
      if (providerContextBytes !== undefined) {
        tool.providerContextBytes = providerContextBytes
      }
      if (estimatedTokens !== undefined) tool.estimatedTokens = estimatedTokens
      if (truncated !== undefined) tool.truncated = truncated
      if (terminationReason !== undefined) tool.terminationReason = terminationReason
      if (skipReason !== undefined) tool.skipReason = skipReason
      if (contentDigest !== undefined) tool.contentDigest = contentDigest
      if (contentSummary !== undefined) tool.contentSummary = contentSummary
      if (duplicate === 'exact' || duplicate === 'near') {
        tool.duplicate = duplicate
      }
      if (duplicateOf !== undefined) tool.duplicateOf = duplicateOf
      if (duplicateSimilarity !== undefined) tool.duplicateSimilarity = duplicateSimilarity
      if ('artifactRefs' in payload) {
        tool.artifactRefs = stringArray(payload.artifactRefs)
      }
      if ('diagnostics' in payload) {
        tool.diagnostics = payload.diagnostics
      }
      if (
        event.type !== 'tool.cancelled' &&
        event.type !== 'tool.skipped' &&
        tool.durationMs !== undefined
      ) {
        addToolTiming(timingByStage, tool.durationMs, tool.diagnostics)
      }
    }
  }

  const providerAttempts = attemptOrder.flatMap((attemptId) => {
    const attempt = attempts.get(attemptId)
    return attempt === undefined ? [] : [finalizeAttempt(attempt)]
  })
  const sources = collectSources(input.result, tools)
  const toolCalls = toolOrder.flatMap((callId) => {
    const tool = tools.get(callId)
    return tool === undefined ? [] : [finalizeToolCall(tool)]
  })
  const recall = collectRecall(providerAttempts, toolCalls)
  const steps = collectSteps(events, providerAttempts, toolCalls, sources)
  const artifactBytes = 0
  let trace: RunTrace = {
    schemaVersion: TRACE_SCHEMA_VERSION,
    source: 'session-events-result',
    authoritativeSources,
    ...(input.result.taskId === undefined ? {} : { taskId: input.result.taskId }),
    runId: input.runId,
    sessionId: input.result.sessionId,
    status: input.result.status,
    ...(input.result.completionReason === undefined
      ? {}
      : { completionReason: input.result.completionReason }),
    ...(budget === undefined ? {} : { budget }),
    startedAt: input.result.startedAt,
    completedAt: input.result.completedAt,
    events,
    sessionRecordCount: input.sessionRecords.length,
    usage: classifyUsage(input.result.usage),
    steps,
    providerAttempts,
    toolCalls,
    sources,
    recall,
    timingBreakdown: createTimingBreakdown(
      [...timingByStage.entries()].map(([stage, durationMs]) => ({
        stage: stage as TimingBreakdown['stages'][number]['stage'],
        durationMs,
      })),
    ),
    size: {
      traceBytes: 0,
      artifactBytes,
      artifactByteRatio: 0,
    },
  }

  for (let index = 0; index < 8; index++) {
    const traceBytes = Buffer.byteLength(serializeRunTrace(trace), 'utf8')
    const artifactByteRatio = traceBytes === 0 ? 0 : artifactBytes / traceBytes
    const next: RunTrace = {
      ...trace,
      size: {
        traceBytes,
        artifactBytes,
        artifactByteRatio,
      },
    }
    if (
      next.size.traceBytes === trace.size.traceBytes &&
      next.size.artifactByteRatio === trace.size.artifactByteRatio
    ) {
      return next
    }
    trace = next
  }

  throw new Error('trace size did not stabilize')
}

export function serializeRunTrace(trace: RunTrace): string {
  return `${JSON.stringify(trace, null, 2)}\n`
}

export function isRunTrace(value: unknown, runId: string, sessionId: string): value is RunTrace {
  if (!isRecord(value)) {
    return false
  }
  return (
    value.schemaVersion === TRACE_SCHEMA_VERSION &&
    value.source === 'session-events-result' &&
    Array.isArray(value.authoritativeSources) &&
    value.authoritativeSources.length === authoritativeSources.length &&
    value.authoritativeSources.every((source, index) => source === authoritativeSources[index]) &&
    value.runId === runId &&
    value.sessionId === sessionId &&
    typeof value.status === 'string' &&
    Array.isArray(value.events) &&
    isRecord(value.usage) &&
    (value.completionReason === undefined || typeof value.completionReason === 'string') &&
    (value.budget === undefined || isRecord(value.budget)) &&
    Array.isArray(value.steps) &&
    Array.isArray(value.providerAttempts) &&
    Array.isArray(value.toolCalls) &&
    Array.isArray(value.sources) &&
    Array.isArray(value.recall) &&
    isRecord(value.timingBreakdown) &&
    isRecord(value.size)
  )
}

function providerAttempt(
  payload: Record<string, unknown>,
  attempts: Map<string, MutableProviderAttempt>,
  order: string[],
): MutableProviderAttempt | undefined {
  const attemptId = stringValue(payload.attemptId)
  const step = integerValue(payload.step)
  const attemptNumber = integerValue(payload.attempt)
  if (attemptId === undefined || step === undefined || attemptNumber === undefined) {
    return undefined
  }
  const existing = attempts.get(attemptId)
  if (existing !== undefined) {
    return existing
  }
  const maxAttempts = integerValue(payload.maxAttempts)
  const attempt: MutableProviderAttempt = {
    step,
    attempt: attemptNumber,
    attemptId,
    status: 'started',
    ...(maxAttempts === undefined ? {} : { maxAttempts }),
    usage: notReportedUsage,
  }
  attempts.set(attemptId, attempt)
  order.push(attemptId)
  return attempt
}

function toolCall(
  payload: Record<string, unknown>,
  tools: Map<string, MutableToolCall>,
  order: string[],
): MutableToolCall | undefined {
  const callId = stringValue(payload.callId)
  const attemptId = stringValue(payload.attemptId)
  const step = integerValue(payload.step)
  const name = stringValue(payload.name)
  if (callId === undefined || attemptId === undefined || step === undefined || name === undefined) {
    return undefined
  }
  const existing = tools.get(callId)
  if (existing !== undefined) {
    return existing
  }
  const tool: MutableToolCall = {
    step,
    attemptId,
    callId,
    name,
    status: 'started',
    artifactRefs: [],
    sourceIds: [],
  }
  tools.set(callId, tool)
  order.push(callId)
  return tool
}

function finalizeAttempt(attempt: MutableProviderAttempt): RunTraceProviderAttempt {
  return {
    step: attempt.step,
    attempt: attempt.attempt,
    attemptId: attempt.attemptId,
    status: attempt.status,
    ...(attempt.maxAttempts === undefined ? {} : { maxAttempts: attempt.maxAttempts }),
    usage: attempt.usage,
    ...(attempt.contextComposition === undefined
      ? {}
      : { contextComposition: attempt.contextComposition }),
    ...(attempt.timingBreakdown === undefined ? {} : { timingBreakdown: attempt.timingBreakdown }),
    ...(attempt.errorCode === undefined ? {} : { errorCode: attempt.errorCode }),
    ...(attempt.retryable === undefined ? {} : { retryable: attempt.retryable }),
    ...(attempt.httpStatus === undefined ? {} : { httpStatus: attempt.httpStatus }),
    ...(attempt.retryAfterMs === undefined ? {} : { retryAfterMs: attempt.retryAfterMs }),
  }
}

function finalizeToolCall(tool: MutableToolCall): RunTraceToolCall {
  return {
    step: tool.step,
    attemptId: tool.attemptId,
    callId: tool.callId,
    name: tool.name,
    status: tool.status,
    ...(tool.durationMs === undefined ? {} : { durationMs: tool.durationMs }),
    ...(tool.rawResultBytes === undefined ? {} : { rawResultBytes: tool.rawResultBytes }),
    ...(tool.providerContextBytes === undefined
      ? {}
      : { providerContextBytes: tool.providerContextBytes }),
    ...(tool.estimatedTokens === undefined ? {} : { estimatedTokens: tool.estimatedTokens }),
    ...(tool.truncated === undefined ? {} : { truncated: tool.truncated }),
    ...(tool.terminationReason === undefined ? {} : { terminationReason: tool.terminationReason }),
    ...(tool.skipReason === undefined ? {} : { skipReason: tool.skipReason }),
    artifactRefs: tool.artifactRefs,
    ...(tool.contentDigest === undefined ? {} : { contentDigest: tool.contentDigest }),
    ...(tool.contentSummary === undefined ? {} : { contentSummary: tool.contentSummary }),
    ...(tool.duplicate === undefined ? {} : { duplicate: tool.duplicate }),
    ...(tool.duplicateOf === undefined ? {} : { duplicateOf: tool.duplicateOf }),
    ...(tool.duplicateSimilarity === undefined
      ? {}
      : { duplicateSimilarity: tool.duplicateSimilarity }),
    sourceIds: tool.sourceIds,
    ...(tool.diagnostics === undefined ? {} : { diagnostics: tool.diagnostics }),
  }
}

function collectSources(
  result: AgentRunResult,
  tools: ReadonlyMap<string, MutableToolCall>,
): readonly RunTraceSource[] {
  const sources = new Map<string, RunTraceSource>()

  for (const recorded of result.toolCalls ?? []) {
    const tool = tools.get(recorded.call.id)
    if (tool === undefined) {
      continue
    }
    const structuredSources = recorded.result.sources
    if (structuredSources !== undefined && structuredSources.length > 0) {
      for (const source of structuredSources) {
        const candidate = asRecord(source)
        if (candidate !== undefined) {
          addSource(sources, candidate, tool)
        }
      }
    } else {
      const parsed = parseJson(recorded.result.content)
      const candidates = sourceCandidates(tool.name, parsed)
      for (const candidate of candidates) {
        addSource(sources, candidate, tool)
      }
    }
    for (const sourceId of diagnosticSourceIds(tool.diagnostics)) {
      appendUnique(tool.sourceIds, sourceId)
      if (!sources.has(sourceId)) {
        sources.set(sourceId, {
          sourceId,
          tool: tool.name,
          step: tool.step,
          callId: tool.callId,
        })
      }
    }
  }

  return [...sources.values()]
}

function collectRecall(
  attempts: readonly RunTraceProviderAttempt[],
  tools: readonly RunTraceToolCall[],
): readonly RecallObservation[] {
  const observations: RecallObservation[] = []
  for (const tool of tools) {
    const recall = parseRecall(asRecord(tool.diagnostics)?.recall)
    if (recall !== undefined) {
      observations.push(recall)
      continue
    }
    const stage = recallStageForTool(tool.name)
    if (stage === undefined) {
      continue
    }
    const diagnostics = asRecord(tool.diagnostics)
    const diagnosticStatus = diagnostics === undefined ? undefined : stringValue(diagnostics.status)
    const retained = tool.status === 'completed' && diagnosticStatus !== 'empty-body' ? 1 : 0
    const droppedReason =
      retained === 1 ? undefined : (diagnosticStatus ?? tool.terminationReason ?? tool.status)
    observations.push(
      createRecallObservation({
        stage,
        discoveredCount: 1,
        retainedCount: retained,
        droppedReasons: droppedReason === undefined ? {} : { [droppedReason]: 1 },
      }),
    )
  }

  for (const attempt of attempts) {
    if (attempt.contextComposition === undefined) {
      continue
    }
    const rawBytes = attempt.contextComposition.raw.bytes
    const projectedBytes = attempt.contextComposition.projected.bytes
    observations.push(
      createRecallObservation({
        stage: 'context',
        discoveredCount: rawBytes,
        retainedCount: projectedBytes,
        droppedReasons: rawBytes > projectedBytes ? { projection: rawBytes - projectedBytes } : {},
      }),
    )
  }
  return observations
}

function collectSteps(
  events: readonly RunEventRecord[],
  attempts: readonly RunTraceProviderAttempt[],
  tools: readonly RunTraceToolCall[],
  sources: readonly RunTraceSource[],
): readonly RunTraceStep[] {
  const stepNumbers = new Set<number>()
  for (const event of events) {
    if (event.type !== 'agent.step') continue
    const step = integerValue(asRecord(event.payload)?.step)
    if (step !== undefined) stepNumbers.add(step)
  }
  for (const attempt of attempts) stepNumbers.add(attempt.step)
  for (const tool of tools) stepNumbers.add(tool.step)

  return [...stepNumbers]
    .sort((left, right) => left - right)
    .map((step) => ({
      step,
      providerAttemptIds: attempts
        .filter((attempt) => attempt.step === step)
        .map((attempt) => attempt.attemptId),
      toolCallIds: tools.filter((tool) => tool.step === step).map((tool) => tool.callId),
      sourceIds: sources.filter((source) => source.step === step).map((source) => source.sourceId),
    }))
}

function sourceCandidates(toolName: string, parsed: unknown): readonly Record<string, unknown>[] {
  const root = asRecord(parsed)
  if (root === undefined) {
    return []
  }
  if (toolName === 'websearch') {
    return Array.isArray(root.results) ? root.results.flatMap(recordArray) : [root]
  }
  const nested = Array.isArray(root.sources)
    ? root.sources.flatMap(recordArray)
    : Array.isArray(root.results)
      ? root.results.flatMap(recordArray)
      : []
  return nested.length > 0 ? nested : [root]
}

function addSource(
  sources: Map<string, RunTraceSource>,
  candidate: Record<string, unknown>,
  tool: MutableToolCall,
): void {
  const url = firstString(candidate, ['finalUrl', 'url', 'link', 'href'])
  const artifactRef = firstString(candidate, ['artifactRef']) ?? tool.artifactRefs[0]
  const sourceId =
    firstString(candidate, ['sourceId', 'source_id']) ?? artifactRef ?? url ?? tool.callId
  appendUnique(tool.sourceIds, sourceId)
  if (sources.has(sourceId)) {
    return
  }
  const title = firstString(candidate, ['title', 'ogTitle', 'name'])
  const publishedAt = firstString(candidate, ['publishedAt', 'published_at', 'published', 'date'])
  const domain = url === undefined ? undefined : domainFromUrl(url)
  sources.set(sourceId, {
    sourceId,
    ...(title === undefined ? {} : { title }),
    ...(url === undefined ? {} : { url }),
    ...(domain === undefined ? {} : { domain }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    tool: tool.name,
    step: tool.step,
    callId: tool.callId,
  })
}

function appendUnique(values: string[], value: string): void {
  if (!values.includes(value)) {
    values.push(value)
  }
}

function domainFromUrl(value: string): string | undefined {
  try {
    return new URL(value).hostname
  } catch {
    return undefined
  }
}

function diagnosticSourceIds(diagnostics: unknown): readonly string[] {
  const root = asRecord(diagnostics)
  if (root === undefined) return []
  const direct = stringArray(root.sourceIds)
  if (direct.length > 0) return direct
  const backends = Array.isArray(root.backends) ? root.backends : []
  return backends.flatMap((backend) => stringArray(asRecord(backend)?.sourceIds))
}

function recallStageForTool(name: string): RecallStage | undefined {
  if (name === 'websearch') return 'search'
  if (name === 'fetch_page') return 'fetch'
  if (name === 'extract_content' || name === 'parse_links') return 'extract'
  return undefined
}

function parseRecall(value: unknown): RecallObservation | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  const stage = stringValue(record.stage)
  const discoveredCount = finiteNumber(record.discoveredCount)
  const retainedCount = finiteNumber(record.retainedCount)
  if (
    (stage !== 'search' && stage !== 'fetch' && stage !== 'extract' && stage !== 'context') ||
    discoveredCount === undefined ||
    retainedCount === undefined
  ) {
    return undefined
  }
  const rawDroppedReasons = asRecord(record.droppedReasons)
  const droppedReasons: Record<string, number> = {}
  if (rawDroppedReasons !== undefined) {
    for (const [reason, count] of Object.entries(rawDroppedReasons)) {
      const numeric = finiteNumber(count)
      if (numeric !== undefined) droppedReasons[reason] = numeric
    }
  }
  return createRecallObservation({ stage, discoveredCount, retainedCount, droppedReasons })
}

function parseUsageObservation(value: unknown): UsageObservation | undefined {
  const record = asRecord(value)
  if (record?.status === 'not-reported' && record.reason === 'provider-omitted') {
    return notReportedUsage
  }
  if (record?.status === 'reported') {
    const usage = asRecord(record.usage)
    if (usage === undefined) return undefined
    const inputTokens = integerValue(usage.inputTokens)
    const outputTokens = integerValue(usage.outputTokens)
    const totalTokens = integerValue(usage.totalTokens)
    return {
      status: 'reported',
      usage: {
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(outputTokens === undefined ? {} : { outputTokens }),
        ...(totalTokens === undefined ? {} : { totalTokens }),
      },
    }
  }
  return undefined
}

function parseContextComposition(value: unknown): ContextComposition | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  const systemPrompt = parseSizeEstimate(record.systemPrompt)
  const messages = parseSizeEstimate(record.messages)
  const toolSchema = parseSizeEstimate(record.toolSchema)
  const toolResults = parseSizeEstimate(record.toolResults)
  const raw = parseSizeEstimate(record.raw)
  const projected = parseSizeEstimate(record.projected)
  if (
    systemPrompt === undefined ||
    messages === undefined ||
    toolSchema === undefined ||
    toolResults === undefined ||
    raw === undefined ||
    projected === undefined
  ) {
    return undefined
  }
  return { systemPrompt, messages, toolSchema, toolResults, raw, projected }
}

function parseSizeEstimate(value: unknown): { bytes: number; estimatedTokens: number } | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  const bytes = integerValue(record.bytes)
  const estimatedTokens = integerValue(record.estimatedTokens)
  if (bytes === undefined || estimatedTokens === undefined) return undefined
  return { bytes, estimatedTokens }
}

function parseTimingBreakdown(value: unknown): TimingBreakdown | undefined {
  const record = asRecord(value)
  if (record === undefined || !Array.isArray(record.stages)) return undefined
  const stages: { stage: string; durationMs: number }[] = []
  for (const item of record.stages) {
    const stage = asRecord(item)
    const name = stage === undefined ? undefined : stringValue(stage.stage)
    const durationMs = stage === undefined ? undefined : finiteNumber(stage.durationMs)
    if (name !== undefined && durationMs !== undefined) {
      stages.push({ stage: name, durationMs })
    }
  }
  return createTimingBreakdown(stages as TimingBreakdown['stages'])
}

function addToolTiming(
  timingByStage: Map<string, number>,
  durationMs: number,
  diagnostics: unknown,
): void {
  const timing = parseTimingBreakdown(asRecord(diagnostics)?.timings)
  if (timing !== undefined && timing.stages.length > 0) {
    addTimingStages(timingByStage, timing.stages)
    return
  }
  addTimingStage(timingByStage, 'tool', durationMs)
}

function addTimingStages(
  timingByStage: Map<string, number>,
  stages: TimingBreakdown['stages'],
): void {
  for (const stage of stages) {
    addTimingStage(timingByStage, stage.stage, stage.durationMs)
  }
}

function addTimingStage(
  timingByStage: Map<string, number>,
  stage: string,
  durationMs: number,
): void {
  timingByStage.set(stage, (timingByStage.get(stage) ?? 0) + durationMs)
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = stringValue(record[key])
    if (value !== undefined) return value
  }
  return undefined
}

function recordArray(value: unknown): Record<string, unknown>[] {
  const record = asRecord(value)
  return record === undefined ? [] : [record]
}

function stringArray(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function integerValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return asRecord(value) !== undefined
}

function parseRunBudget(value: unknown): RunTraceBudget | undefined {
  const candidate = asRecord(value)
  if (candidate === undefined) {
    return undefined
  }
  const profile = candidate.profile
  if (profile !== 'balanced' && profile !== 'high-recall') {
    return undefined
  }
  const limits = asRecord(candidate.limits)
  if (limits === undefined) {
    return undefined
  }
  const keys: readonly (keyof RunBudgetLimits)[] = [
    'maxSearches',
    'maxFetches',
    'maxRedirects',
    'maxContextBytes',
    'maxContextTokens',
    'maxRetrievalRounds',
    'maxWallTimeMs',
    'maxParallelReadOnlyCalls',
  ]
  const parsed: Partial<Record<keyof RunBudgetLimits, number>> = {}
  for (const key of keys) {
    const number = integerValue(limits[key])
    if (number === undefined || number < 0) {
      return undefined
    }
    parsed[key] = number
  }
  return {
    profile: profile as RunBudgetProfileName,
    limits: parsed as RunBudgetLimits,
  }
}
