import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { redactValue, restoreSession } from '@crawler-agent/core/index.js'
import type {
  AgentRunResult,
  RunEventRecord,
  RunRecord,
  SessionRecord,
} from '@crawler-agent/core/index.js'
import { getArtifact, listArtifactRefs, putArtifact, removeArtifact } from './artifacts.js'
import { RunStoreError } from './errors.js'
import { createLegacyRunTrace, createRunTrace, isRunTrace, serializeRunTrace } from './trace.js'
import type {
  ArtifactCleanupResult,
  JsonlRunStore,
  RunTrace,
  RunWriter,
  StoredRun,
} from './types.js'

export interface JsonlRunStoreOptions {
  readonly rootDir: string
}

const sessionFileName = 'session.jsonl'
const eventsFileName = 'events.jsonl'
const resultFileName = 'result.json'
const traceFileName = 'trace.json'

export function createJsonlRunStore(options: JsonlRunStoreOptions): JsonlRunStore {
  const runsRoot = options.rootDir

  return {
    async beginRun(input): Promise<RunWriter> {
      assertValidRunId(input.runId)
      if (input.sessionId.length === 0) {
        throw new RunStoreError('invalid-record', 'session id must not be empty')
      }
      if (input.session.id !== input.sessionId) {
        throw new RunStoreError('invalid-record', 'session id does not match session object')
      }
      const { session } = input
      return {
        runId: input.runId,
        sessionId: input.sessionId,
        async commit(result) {
          await commitRun(
            runsRoot,
            input.taskId,
            input.runId,
            input.sessionId,
            input.runId,
            session.records(),
            result,
          )
        },
      }
    },

    async loadRun(runId): Promise<StoredRun> {
      assertValidRunId(runId)
      return loadRun(runsRoot, runId)
    },

    async loadTrace(runId): Promise<RunTrace> {
      assertValidRunId(runId)
      return (await loadRun(runsRoot, runId)).trace
    },

    async replayRun(runId, replayOptions = {}): Promise<StoredRun> {
      assertValidRunId(runId)
      const storedRun = await loadRun(runsRoot, runId)
      for (const event of storedRun.events) {
        await replayOptions.onEvent?.(event)
      }
      return storedRun
    },

    async put(content) {
      return putArtifact(runsRoot, content)
    },

    async get(ref): Promise<string> {
      return getArtifact(runsRoot, ref)
    },

    async cleanupOrphanedArtifacts(): Promise<ArtifactCleanupResult> {
      return cleanupOrphanedArtifacts(runsRoot)
    },
  }
}

async function cleanupOrphanedArtifacts(runsRoot: string): Promise<ArtifactCleanupResult> {
  const artifactRefs = await listArtifactRefs(runsRoot)
  let entries
  try {
    entries = await readdir(runsRoot, { withFileTypes: true })
  } catch (cause) {
    if (isFileNotFound(cause)) {
      return { scanned: 0, removed: [], retained: [] }
    }
    throw new RunStoreError('invalid-record', 'failed to inspect run store root', { cause })
  }

  const referenced = new Set<string>()
  for (const entry of entries) {
    if (entry.name === '.artifacts') {
      continue
    }
    if (!entry.isDirectory() || !isValidRunId(entry.name)) {
      throw new RunStoreError(
        'invalid-record',
        `cannot clean artifacts because ${JSON.stringify(entry.name)} is not a valid run directory`,
      )
    }

    let storedRun: StoredRun
    try {
      storedRun = await loadRun(runsRoot, entry.name)
    } catch (cause) {
      throw new RunStoreError(
        'invalid-record',
        `cannot clean artifacts because run ${entry.name} could not be loaded`,
        { cause },
      )
    }
    for (const ref of collectReferencedArtifacts(storedRun)) {
      referenced.add(ref)
    }
  }

  const removed: string[] = []
  const retained: string[] = []
  for (const ref of artifactRefs) {
    if (referenced.has(ref)) {
      retained.push(ref)
      continue
    }
    await removeArtifact(runsRoot, ref)
    removed.push(ref)
  }
  return { scanned: artifactRefs.length, removed, retained }
}

function collectReferencedArtifacts(storedRun: StoredRun): readonly string[] {
  const refs = new Set<string>()
  for (const tool of storedRun.trace.toolCalls) {
    for (const ref of tool.artifactRefs) {
      refs.add(ref)
    }
  }
  for (const recorded of storedRun.result.toolCalls ?? []) {
    for (const ref of recorded.result.artifactRefs ?? []) {
      refs.add(ref)
    }
  }
  for (const record of storedRun.session.records()) {
    if (record.kind !== 'message' || record.message.role !== 'tool') {
      continue
    }
    for (const ref of record.message.artifactRefs ?? []) {
      refs.add(ref)
    }
  }
  return [...refs]
}

async function commitRun(
  runsRoot: string,
  taskId: string | undefined,
  runId: string,
  sessionId: string,
  writerRunId: string,
  sessionRecords: readonly SessionRecord[],
  result: AgentRunResult,
): Promise<void> {
  assertCommittableResult(result, runId, sessionId, writerRunId, sessionRecords)
  assertTaskAssociation(taskId, result)

  const sanitizedSessionRecords = sanitizeForPersistence(sessionRecords)
  const sanitizedResult = sanitizeForPersistence(result)
  assertCommittableResult(sanitizedResult, runId, sessionId, writerRunId, sanitizedSessionRecords)
  const trace = createRunTrace({
    runId,
    sessionRecords: sanitizedSessionRecords,
    result: sanitizedResult,
  })

  const runDirectory = join(runsRoot, runId)
  const finalPaths = finalFilePaths(runDirectory)
  const temporarySuffix = `.${randomUUID()}.tmp`
  const temporaryPaths = {
    session: `${finalPaths.session}${temporarySuffix}`,
    events: `${finalPaths.events}${temporarySuffix}`,
    result: `${finalPaths.result}${temporarySuffix}`,
    trace: `${finalPaths.trace}${temporarySuffix}`,
  }
  let createdRunDirectory = false

  try {
    await mkdir(runsRoot, { recursive: true })
    await mkdir(runDirectory)
    createdRunDirectory = true
    await Promise.all([
      writeFile(temporaryPaths.session, serializeJsonl(sanitizedSessionRecords), 'utf8'),
      writeFile(temporaryPaths.events, serializeJsonl(sanitizedResult.events ?? []), 'utf8'),
      writeFile(temporaryPaths.result, `${JSON.stringify(sanitizedResult, null, 2)}\n`, 'utf8'),
      writeFile(temporaryPaths.trace, serializeRunTrace(trace), 'utf8'),
    ])
    await rename(temporaryPaths.session, finalPaths.session)
    await rename(temporaryPaths.events, finalPaths.events)
    await rename(temporaryPaths.result, finalPaths.result)
    await rename(temporaryPaths.trace, finalPaths.trace)
  } catch (cause) {
    if (cause instanceof RunStoreError) {
      throw cause
    }
    if (createdRunDirectory) {
      await cleanupFailedCommit(runDirectory, [
        temporaryPaths.session,
        temporaryPaths.events,
        temporaryPaths.result,
        temporaryPaths.trace,
        finalPaths.session,
        finalPaths.events,
        finalPaths.result,
        finalPaths.trace,
      ])
    }
    throw new RunStoreError('write-failed', `failed to write run ${runId}`, { cause })
  }
}

async function cleanupFailedCommit(runDirectory: string, paths: readonly string[]): Promise<void> {
  await Promise.allSettled(paths.map((path) => rm(path, { force: true })))
  await rm(runDirectory, { recursive: false, force: true }).catch(() => undefined)
}

async function loadRun(runsRoot: string, runId: string): Promise<StoredRun> {
  const runDirectory = join(runsRoot, runId)
  const paths = finalFilePaths(runDirectory)
  try {
    const directoryInfo = await stat(runDirectory)
    if (!directoryInfo.isDirectory()) {
      throw new RunStoreError('invalid-record', `run path is not a directory: ${runId}`)
    }
  } catch (cause) {
    if (cause instanceof RunStoreError) {
      throw cause
    }
    if (isFileNotFound(cause)) {
      throw new RunStoreError('run-not-found', `run not found: ${runId}`, { cause })
    }
    throw new RunStoreError('invalid-record', `failed to inspect run ${runId}`, { cause })
  }

  let sessionText: string
  let eventsText: string
  let resultText: string

  try {
    ;[sessionText, eventsText, resultText] = await Promise.all([
      readFile(paths.session, 'utf8'),
      readFile(paths.events, 'utf8'),
      readFile(paths.result, 'utf8'),
    ])
  } catch (cause) {
    if (isFileNotFound(cause)) {
      throw new RunStoreError('invalid-record', `run ${runId} is incomplete`, { cause })
    }
    throw new RunStoreError('invalid-record', `failed to read run ${runId}`, { cause })
  }

  const sessionRecords = parseJsonl(sessionText, 'session', validateSessionRecord)
  const events = parseJsonl(eventsText, 'events', validateEventRecord)
  const result = parseResult(resultText)

  let session
  try {
    session = restoreSession(result.sessionId, sessionRecords)
  } catch (cause) {
    throw new RunStoreError('invalid-record', 'session records must be contiguous', { cause })
  }

  assertConsistentRun(runId, session.id, sessionRecords, events, result)

  const expectedTrace = createRunTrace({ runId, sessionRecords, result })
  const legacyExpectedTrace = createLegacyRunTrace({ runId, sessionRecords, result })
  const trace = await loadTraceFile(
    paths.trace,
    runId,
    result.sessionId,
    expectedTrace,
    legacyExpectedTrace,
  )

  return {
    runId,
    sessionId: result.sessionId,
    session,
    events,
    result,
    trace,
  }
}

async function loadTraceFile(
  tracePath: string,
  runId: string,
  sessionId: string,
  expectedTrace: RunTrace,
  legacyExpectedTrace: RunTrace,
): Promise<RunTrace> {
  let traceText: string
  try {
    traceText = await readFile(tracePath, 'utf8')
  } catch (cause) {
    if (isFileNotFound(cause)) {
      return expectedTrace
    }
    throw new RunStoreError('invalid-record', `failed to read trace for run ${runId}`, { cause })
  }

  let trace: unknown
  try {
    trace = JSON.parse(traceText)
  } catch (cause) {
    throw new RunStoreError('invalid-record', `trace.json for run ${runId} is malformed`, { cause })
  }

  if (
    !isRunTrace(trace, runId, sessionId) ||
    (!isDeepStrictEqual(trace, expectedTrace) && !isDeepStrictEqual(trace, legacyExpectedTrace))
  ) {
    throw new RunStoreError(
      'invalid-record',
      `trace.json for run ${runId} is not a faithful derivation of authoritative files`,
    )
  }

  return trace
}

function assertTaskAssociation(taskId: string | undefined, result: AgentRunResult): void {
  if (taskId !== undefined && result.taskId !== taskId) {
    throw new RunStoreError(
      'inconsistent-run',
      `result task id ${JSON.stringify(result.taskId)} does not match writer task id ${JSON.stringify(taskId)}`,
    )
  }
}

function sanitizeForPersistence<T>(value: T): T {
  return redactValue(value) as T
}

function assertCommittableResult(
  result: AgentRunResult,
  runId: string,
  sessionId: string,
  writerRunId: string,
  sessionRecords: readonly SessionRecord[],
): void {
  if (result.runId !== runId || result.runId !== writerRunId || result.sessionId !== sessionId) {
    throw new RunStoreError(
      'inconsistent-run',
      `result identity does not match the run writer: ${result.runId}/${result.sessionId} != ${writerRunId}/${sessionId}`,
    )
  }
  if (!Array.isArray(result.events)) {
    throw new RunStoreError('inconsistent-run', 'result must include persisted events')
  }
  validateEventSequence(result.events)
  const finalRecord = sessionRecords.at(-1)
  if (finalRecord?.kind !== 'run' || !isDeepStrictEqual(finalRecord.run, result)) {
    throw new RunStoreError(
      'inconsistent-run',
      'writer session must end with the same run record as the committed result',
    )
  }
}

function assertConsistentRun(
  runId: string,
  sessionId: string,
  sessionRecords: readonly SessionRecord[],
  events: readonly RunEventRecord[],
  result: AgentRunResult,
): void {
  if (result.runId !== runId || result.sessionId !== sessionId) {
    throw new RunStoreError('inconsistent-run', 'result identity does not match stored files')
  }
  validateEventSequence(events)
  if (!isDeepStrictEqual(result.events, events)) {
    throw new RunStoreError('inconsistent-run', 'event snapshot does not match events.jsonl')
  }
  for (const event of events) {
    if (event.runId !== result.runId) {
      throw new RunStoreError('inconsistent-run', 'event run id does not match result')
    }
    if (
      !isObject(event.payload) ||
      event.payload.runId !== result.runId ||
      event.payload.sessionId !== result.sessionId
    ) {
      throw new RunStoreError('inconsistent-run', 'event payload identity does not match result')
    }
  }

  const finalRecord = sessionRecords.at(-1)
  if (finalRecord?.kind !== 'run' || finalRecord.run === undefined) {
    throw new RunStoreError('inconsistent-run', 'session must end with a run record')
  }
  if (!isDeepStrictEqual(finalRecord.run, result)) {
    throw new RunStoreError('inconsistent-run', 'session run record does not match result')
  }
}

function parseResult(text: string): AgentRunResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (cause) {
    throw new RunStoreError('invalid-record', 'result.json must contain valid JSON', { cause })
  }
  if (!isAgentRunResult(value)) {
    throw new RunStoreError('invalid-record', 'result.json has an invalid run result')
  }
  return value
}

function parseJsonl<T>(
  text: string,
  label: string,
  validate: (value: unknown) => value is T,
): readonly T[] {
  if (text.length === 0) {
    throw new RunStoreError('invalid-record', `${label}.jsonl must not be empty`)
  }
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  if (lines.length === 0 || lines.some((line) => line.trim().length === 0)) {
    throw new RunStoreError('invalid-record', `${label}.jsonl contains an empty record`)
  }
  const values: T[] = []
  for (const line of lines) {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch (cause) {
      throw new RunStoreError('invalid-record', `${label}.jsonl contains malformed JSON`, {
        cause,
      })
    }
    if (!validate(value)) {
      throw new RunStoreError('invalid-record', `${label}.jsonl contains an invalid record`)
    }
    values.push(value)
  }
  return values
}

function validateSessionRecord(value: unknown): value is SessionRecord {
  if (!isObject(value)) {
    return false
  }
  if (
    typeof value.seq !== 'number' ||
    !Number.isInteger(value.seq) ||
    value.seq < 1 ||
    typeof value.at !== 'string' ||
    Number.isNaN(Date.parse(value.at))
  ) {
    return false
  }
  if (value.kind === 'message') {
    return isMessage(value.message)
  }
  if (value.kind === 'run') {
    return isRunRecord(value.run)
  }
  return false
}

function validateEventRecord(value: unknown): value is RunEventRecord {
  return isRunEventRecord(value)
}

function validateEventSequence(events: readonly RunEventRecord[]): void {
  if (events.length === 0) {
    throw new RunStoreError('invalid-record', 'events.jsonl must not be empty')
  }
  if (events.some((event, index) => event.seq !== index + 1)) {
    throw new RunStoreError('invalid-record', 'event records must be contiguous')
  }
}

function isAgentRunResult(value: unknown): value is AgentRunResult {
  if (!isRunRecord(value)) {
    return false
  }
  return Array.isArray(value.toolCalls) && Array.isArray(value.events)
}

function isMessage(value: unknown): boolean {
  if (!isObject(value)) {
    return false
  }
  if (value.role === 'system' || value.role === 'user') {
    return typeof value.content === 'string'
  }
  if (value.role === 'assistant') {
    return (
      typeof value.content === 'string' &&
      (value.toolCalls === undefined ||
        (Array.isArray(value.toolCalls) && value.toolCalls.every(isToolCall)))
    )
  }
  if (value.role === 'tool') {
    return (
      typeof value.toolCallId === 'string' &&
      typeof value.name === 'string' &&
      typeof value.content === 'string' &&
      (value.isError === undefined || typeof value.isError === 'boolean') &&
      isToolResultMetadata(value)
    )
  }
  return false
}

function isToolCall(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    isObject(value.arguments) &&
    !Array.isArray(value.arguments)
  )
}

function isToolResult(value: unknown): boolean {
  if (
    !isObject(value) ||
    typeof value.content !== 'string' ||
    (value.isError !== undefined && typeof value.isError !== 'boolean') ||
    !isToolResultMetadata(value)
  ) {
    return false
  }
  return (
    value.sources === undefined ||
    (Array.isArray(value.sources) && value.sources.every(isToolResultSource))
  )
}

function isToolResultMetadata(value: Record<string, unknown>): boolean {
  if (
    value.errorCode !== undefined &&
    (!isToolErrorCode(value.errorCode) || value.isError !== true)
  ) {
    return false
  }
  if (
    (value.rawResultBytes !== undefined && !isNonNegativeInteger(value.rawResultBytes)) ||
    (value.providerContextBytes !== undefined &&
      !isNonNegativeInteger(value.providerContextBytes)) ||
    (value.estimatedTokens !== undefined && !isNonNegativeInteger(value.estimatedTokens)) ||
    (value.truncated !== undefined && typeof value.truncated !== 'boolean') ||
    (value.terminationReason !== undefined && !isToolTerminationReason(value.terminationReason)) ||
    (value.artifactRefs !== undefined && !isStringArray(value.artifactRefs)) ||
    (value.segmentRefs !== undefined && !isStringArray(value.segmentRefs)) ||
    (value.contentDigest !== undefined && !isContentDigest(value.contentDigest)) ||
    (value.contentSummary !== undefined && !isBoundedContentSummary(value.contentSummary)) ||
    (value.duplicate !== undefined && value.duplicate !== 'exact' && value.duplicate !== 'near') ||
    (value.duplicateOf !== undefined && typeof value.duplicateOf !== 'string') ||
    (value.duplicateSimilarity !== undefined && !isUnitIntervalNumber(value.duplicateSimilarity))
  ) {
    return false
  }
  return true
}

function isToolErrorCode(value: unknown): boolean {
  return (
    value === 'timeout' ||
    value === 'invalid-input' ||
    value === 'not-found' ||
    value === 'execution-error' ||
    value === 'artifact-error' ||
    value === 'budget-exhausted' ||
    value === 'resource-limit'
  )
}

function isToolTerminationReason(value: unknown): boolean {
  return (
    value === 'completed' ||
    value === 'error' ||
    value === 'timeout' ||
    value === 'cancelled' ||
    value === 'truncated' ||
    value === 'size-limit' ||
    value === 'time-limit' ||
    value === 'budget-exhausted'
  )
}

function isToolResultSource(value: unknown): boolean {
  if (!isObject(value) || typeof value.sourceId !== 'string' || value.sourceId.length === 0) {
    return false
  }
  const stringFields = ['title', 'url', 'finalUrl', 'domain', 'publishedAt', 'snippet', 'provider']
  if (
    stringFields.some((field) => value[field] !== undefined && typeof value[field] !== 'string')
  ) {
    return false
  }
  if (
    (value.canonicalUrl !== undefined && !isHttpUrl(value.canonicalUrl)) ||
    (value.redirectChain !== undefined &&
      (!Array.isArray(value.redirectChain) || !value.redirectChain.every(isHttpUrl))) ||
    (value.contentDigest !== undefined && !isContentDigest(value.contentDigest)) ||
    (value.updatedAt !== undefined && !isTimestamp(value.updatedAt))
  ) {
    return false
  }
  return (
    (value.score === undefined || isFiniteNumber(value.score)) &&
    (value.rank === undefined || isNonNegativeInteger(value.rank))
  )
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return false
  }
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isContentDigest(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value)
}

function isBoundedContentSummary(value: unknown): value is string {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 512
}

function isUnitIntervalNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isRecordedToolCall(value: unknown): boolean {
  return (
    isObject(value) &&
    isToolCall(value.call) &&
    isToolResult(value.result) &&
    typeof value.durationMs === 'number' &&
    Number.isFinite(value.durationMs) &&
    value.durationMs >= 0
  )
}

function isRunEventRecord(value: unknown): value is RunEventRecord {
  return (
    isObject(value) &&
    typeof value.seq === 'number' &&
    Number.isInteger(value.seq) &&
    value.seq >= 1 &&
    isTimestamp(value.at) &&
    typeof value.runId === 'string' &&
    value.runId.length > 0 &&
    typeof value.type === 'string' &&
    value.type.length > 0 &&
    isObject(value.payload)
  )
}

function isRunRecord(value: unknown): value is RunRecord {
  if (!isObject(value)) {
    return false
  }
  const baseValid =
    typeof value.runId === 'string' &&
    value.runId.length > 0 &&
    typeof value.sessionId === 'string' &&
    value.sessionId.length > 0 &&
    isTimestamp(value.startedAt) &&
    isTimestamp(value.completedAt) &&
    typeof value.steps === 'number' &&
    Number.isInteger(value.steps) &&
    value.steps >= 0 &&
    (value.completionReason === undefined || isRunCompletionReason(value.completionReason)) &&
    (value.partial === undefined || typeof value.partial === 'boolean') &&
    (value.budgetResource === undefined || isRunBudgetResource(value.budgetResource)) &&
    (value.finalizationTrigger === undefined ||
      isRunFinalizationTrigger(value.finalizationTrigger)) &&
    (value.toolCalls === undefined ||
      (Array.isArray(value.toolCalls) && value.toolCalls.every(isRecordedToolCall))) &&
    (value.events === undefined ||
      (Array.isArray(value.events) && value.events.every(isRunEventRecord))) &&
    (value.usage === undefined || isRunUsage(value.usage)) &&
    (value.metrics === undefined || isRunMetrics(value.metrics))
  if (!baseValid) {
    return false
  }
  if (value.status === 'completed') {
    return (
      typeof value.answer === 'string' &&
      value.error === undefined &&
      value.cancelReason === undefined
    )
  }
  if (value.status === 'failed') {
    return (
      typeof value.error === 'string' &&
      value.answer === undefined &&
      value.cancelReason === undefined &&
      hasValidProviderFailureMetadata(value)
    )
  }
  if (value.status === 'max-steps-reached') {
    return (
      value.answer === undefined && value.error === undefined && value.cancelReason === undefined
    )
  }
  if (value.status === 'cancelled') {
    return (
      isRunCancelReason(value.cancelReason) &&
      value.answer === undefined &&
      value.error === undefined
    )
  }
  return false
}

function isRunCancelReason(value: unknown): boolean {
  return value === 'user' || value === 'timeout' || value === 'shutdown' || value === 'unknown'
}

function isRunCompletionReason(value: unknown): boolean {
  return (
    value === 'completed' ||
    value === 'budget-exhausted' ||
    value === 'max-steps-reached' ||
    value === 'tool-failure-limit' ||
    value === 'cancelled' ||
    value === 'failed'
  )
}

function isRunBudgetResource(value: unknown): boolean {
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

function isRunFinalizationTrigger(value: unknown): boolean {
  return (
    value === 'soft-budget' ||
    value === 'budget-exhausted' ||
    value === 'max-steps-reached' ||
    value === 'tool-failure-limit'
  )
}

function hasValidProviderFailureMetadata(value: Record<string, unknown>): boolean {
  if (
    value.errorCode === undefined &&
    value.retryable === undefined &&
    value.attempts === undefined
  ) {
    return true
  }
  return (
    isAgentErrorCode(value.errorCode) &&
    typeof value.retryable === 'boolean' &&
    typeof value.attempts === 'number' &&
    Number.isInteger(value.attempts) &&
    value.attempts >= 1
  )
}

function isAgentErrorCode(value: unknown): boolean {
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

function isRunUsage(value: unknown): boolean {
  if (!isObject(value) || Array.isArray(value)) {
    return false
  }
  return (
    (value.inputTokens === undefined || isTokenCount(value.inputTokens)) &&
    (value.outputTokens === undefined || isTokenCount(value.outputTokens)) &&
    (value.totalTokens === undefined || isTokenCount(value.totalTokens)) &&
    (value.estimatedCostUsd === undefined || isNonNegativeFiniteNumber(value.estimatedCostUsd))
  )
}

function isRunMetrics(value: unknown): boolean {
  if (!isObject(value) || Array.isArray(value)) {
    return false
  }
  return (
    isNonNegativeFiniteNumber(value.durationMs) &&
    isNonNegativeFiniteNumber(value.providerDurationMs) &&
    isNonNegativeInteger(value.providerAttempts) &&
    isNonNegativeInteger(value.providerRetries) &&
    isNonNegativeInteger(value.toolCalls) &&
    isNonNegativeFiniteNumber(value.toolDurationMs)
  )
}

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function assertValidRunId(runId: string): void {
  if (!isValidRunId(runId)) {
    throw new RunStoreError('invalid-run-id', `invalid run id: ${JSON.stringify(runId)}`)
  }
}

function isValidRunId(runId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId)
}

function finalFilePaths(runDirectory: string): {
  readonly session: string
  readonly events: string
  readonly result: string
  readonly trace: string
} {
  return {
    session: join(runDirectory, sessionFileName),
    events: join(runDirectory, eventsFileName),
    result: join(runDirectory, resultFileName),
    trace: join(runDirectory, traceFileName),
  }
}

function serializeJsonl(records: readonly unknown[]): string {
  return `${records.map((record) => JSON.stringify(record)).join('\n')}\n`
}

function isFileNotFound(error: unknown): boolean {
  return isObject(error) && error.code === 'ENOENT'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
