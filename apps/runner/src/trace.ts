import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { AgentRunResult } from '@crawler-agent/core/index.js'
import { sanitizeText, sanitizeValue, truncateUtf8 } from './redaction.js'

const TRACE_MAX_BYTES = 4 * 1024 * 1024
const TRACE_CONTENT_MAX_BYTES = 256 * 1024
const TRACE_ARGUMENTS_MAX_BYTES = 64 * 1024

export interface RunnerTraceInput {
  readonly prompt: string
  readonly systemPrompt: string
  readonly result: AgentRunResult
  readonly secret: string
}

export interface RunnerTraceRecord {
  readonly seq: number
  readonly turn: number
  readonly time: number
  readonly role: 'system' | 'user' | 'context' | 'assistant' | 'tool'
  readonly content?: string
  readonly name?: string
  readonly arguments?: Readonly<Record<string, unknown>>
  readonly result?: string
  readonly end_time?: number
}

export function buildRunnerTraceRecords(input: RunnerTraceInput): RunnerTraceRecord[] {
  const startTime = toUnixMs(input.result.startedAt)
  const endTime = toUnixMs(input.result.completedAt)
  const records: RunnerTraceRecord[] = [
    {
      seq: 0,
      turn: 0,
      time: startTime,
      role: 'system',
      content: boundedText(input.systemPrompt, input.secret),
    },
    {
      seq: 1,
      turn: 1,
      time: startTime,
      role: 'user',
      content: boundedText(input.prompt, input.secret),
    },
  ]

  for (const toolCall of input.result.toolCalls) {
    records.push({
      seq: records.length,
      turn: 1,
      time: endTime,
      role: 'assistant',
      content: '',
    })
    records.push({
      seq: records.length,
      turn: 1,
      time: endTime,
      role: 'tool',
      name: sanitizeText(toolCall.call.name, input.secret),
      arguments: boundedArguments(toolCall.call.arguments, input.secret),
      result: boundedText(toolCall.result.content, input.secret),
      end_time: endTime,
    })
  }

  records.push({
    seq: records.length,
    turn: 1,
    time: endTime,
    role: 'assistant',
    content: boundedText(terminalAnswer(input.result), input.secret),
  })
  return records
}

export async function writeRunnerTrace(
  traceDirectory: string,
  input: RunnerTraceInput,
): Promise<string> {
  const records = buildRunnerTraceRecords(input)
  const lines: string[] = []
  let usedBytes = 0
  for (const record of records) {
    const line = JSON.stringify(record)
    const lineBytes = Buffer.byteLength(line, 'utf8') + 1
    if (usedBytes + lineBytes > TRACE_MAX_BYTES) {
      break
    }
    lines.push(line)
    usedBytes += lineBytes
  }
  if (lines.length === 0) {
    throw new Error('Runner trace exceeded the 4 MiB limit before the first record')
  }
  const path = resolve(traceDirectory, `trace-${input.result.runId}.jsonl`)
  await writeFile(path, `${lines.join('\n')}\n`, 'utf8')
  return path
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

function toUnixMs(timestamp: string): number {
  const parsed = Date.parse(timestamp)
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function boundedText(value: string, secret: string): string {
  return truncateUtf8(sanitizeText(value, secret), TRACE_CONTENT_MAX_BYTES)
}

function boundedArguments(
  value: Readonly<Record<string, unknown>>,
  secret: string,
): Readonly<Record<string, unknown>> {
  const sanitized = sanitizeValue(value, secret)
  const serialized = JSON.stringify(sanitized)
  if (Buffer.byteLength(serialized, 'utf8') <= TRACE_ARGUMENTS_MAX_BYTES) {
    return sanitized as Readonly<Record<string, unknown>>
  }
  return { truncated: true, content: truncateUtf8(serialized, TRACE_ARGUMENTS_MAX_BYTES) }
}
