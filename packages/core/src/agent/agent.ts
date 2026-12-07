import { randomUUID } from 'node:crypto'
import type { AssistantMessage } from '../session/index.js'
import type { Provider, LlmResponse } from '../llm.js'
import type { ToolExecutor, ToolRegistry } from '../tools/index.js'
import type { AgentEventDispatcher, AgentEventMap } from '../events.js'
import type { RecordedToolCall, RunEventRecord, RunRecord, Session } from '../session/index.js'
import type { AgentStatus } from '../session/types.js'

export const DEFAULT_SYSTEM_PROMPT = 'You are a helpful agent.'

export interface AgentRunOptions {
  readonly maxSteps?: number
  readonly runId?: string
}

export type AgentRunResult = RunRecord & {
  readonly answer: string
  readonly toolCalls: readonly RecordedToolCall[]
}

export interface AgentLoop {
  run(session: Session, input: string, options?: AgentRunOptions): Promise<AgentRunResult>
}

export interface AgentLoopDependencies {
  readonly provider: Provider
  readonly registry: ToolRegistry
  readonly executor: ToolExecutor
  readonly events: AgentEventDispatcher
  readonly systemPrompt?: string
}

export function createAgentLoop(dependencies: AgentLoopDependencies): AgentLoop {
  return {
    async run(session, input, options = {}) {
      const maxSteps = options.maxSteps ?? 8
      const runId = options.runId ?? randomUUID()
      const startedAt = new Date().toISOString()
      let steps = 0
      let answer = ''
      let eventSeq = 0
      const recordedToolCalls: RecordedToolCall[] = []
      const recordedEvents: RunEventRecord[] = []

      const emitAndRecord = async <K extends keyof AgentEventMap & string>(
        type: K,
        event: AgentEventMap[K],
      ): Promise<void> => {
        recordedEvents.push({
          seq: ++eventSeq,
          at: new Date().toISOString(),
          runId,
          type,
          payload: event,
        })
        await dependencies.events.emit(type, event)
      }

      await emitAndRecord('agent.started', { runId, sessionId: session.id, input })
      const systemPrompt = dependencies.systemPrompt ?? DEFAULT_SYSTEM_PROMPT
      const hasSystemMessage = session.messages().some((message) => message.role === 'system')
      if (!hasSystemMessage) {
        session.appendMessage({ role: 'system', content: systemPrompt })
      }
      session.appendMessage({ role: 'user', content: input })
      try {
        while (steps < maxSteps) {
          steps++
          await emitAndRecord('agent.step', { runId, sessionId: session.id, step: steps })
          const response = await dependencies.provider.request({
            systemPrompt,
            messages: session.messages(),
            tools: dependencies.registry.list(),
          })
          assertLlmResponse(response)
          if (response.type === 'final') {
            answer = response.content
            const message: AssistantMessage = { role: 'assistant', content: answer }
            session.appendMessage(message)
            const status: AgentStatus = 'completed'
            await emitAndRecord('agent.completed', {
              runId,
              sessionId: session.id,
              steps,
              answer,
            })
            const completedAt = new Date().toISOString()
            const result: AgentRunResult = {
              runId,
              sessionId: session.id,
              startedAt,
              completedAt,
              status,
              steps,
              answer,
              toolCalls: [...recordedToolCalls],
              events: [...recordedEvents],
            }
            session.appendRun(result)
            return result
          }
          const assistant: AssistantMessage = {
            role: 'assistant',
            content: response.content ?? '',
            toolCalls: response.toolCalls,
          }
          session.appendMessage(assistant)
          for (const call of response.toolCalls) {
            await emitAndRecord('tool.called', {
              runId,
              sessionId: session.id,
              name: call.name,
            })
            const execution = await dependencies.executor.execute(call)
            recordedToolCalls.push({
              call,
              result: execution.result,
              durationMs: execution.durationMs,
            })
            session.appendMessage({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: execution.result.content,
              isError: execution.result.isError === true,
            })
            await emitAndRecord(execution.result.isError ? 'tool.failed' : 'tool.completed', {
              runId,
              sessionId: session.id,
              name: call.name,
              durationMs: execution.durationMs,
            })
          }
        }
        const status: AgentStatus = 'max-steps-reached'
        const completedAt = new Date().toISOString()
        const result: AgentRunResult = {
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status,
          steps,
          answer: '',
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
        session.appendRun(result)
        return result
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const status: AgentStatus = 'failed'
        await emitAndRecord('agent.failed', { runId, sessionId: session.id, error: message })
        const completedAt = new Date().toISOString()
        const result: AgentRunResult = {
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status,
          steps,
          answer: '',
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
          error: message,
        }
        session.appendRun(result)
        return result
      }
    },
  }
}

function assertLlmResponse(response: unknown): asserts response is LlmResponse {
  if (typeof response !== 'object' || response === null) {
    throw new Error('provider returned an invalid response')
  }
  const candidate = response as { type?: unknown; content?: unknown; toolCalls?: unknown }
  if (candidate.type === 'final') {
    if (typeof candidate.content !== 'string') {
      throw new Error('provider returned an invalid final response')
    }
    return
  }
  if (candidate.type === 'tool-calls') {
    if (!Array.isArray(candidate.toolCalls)) {
      throw new Error('provider returned an invalid tool-calls response')
    }
    return
  }
  throw new Error('provider returned an invalid response')
}
