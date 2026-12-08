import type { AssistantMessage } from '../session/index.js'
import type { Provider, LlmResponse } from '../llm.js'
import type { ToolRuntime } from '../tools/index.js'
import type { AgentEventDispatcher, AgentEventMap } from '../events.js'
import type { RecordedToolCall, RunEventRecord, RunRecord, Session } from '../session/index.js'

export const DEFAULT_SYSTEM_PROMPT = 'You are a helpful agent.'

export interface AgentRunOptions {
  readonly maxSteps?: number
  readonly runId: string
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
      const { runId } = options
      const startedAt = new Date().toISOString()
      let steps = 0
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

      let outcome: AgentOutcome
      try {
        await emitAndRecord('agent.started', { runId, sessionId: session.id, input })
        const systemPrompt = dependencies.systemPrompt ?? DEFAULT_SYSTEM_PROMPT
        const hasSystemMessage = session.messages().some((message) => message.role === 'system')
        if (!hasSystemMessage) {
          session.appendMessage({ role: 'system', content: systemPrompt })
        }
        session.appendMessage({ role: 'user', content: input })

        while (steps < maxSteps) {
          steps++
          await emitAndRecord('agent.step', { runId, sessionId: session.id, step: steps })
          const response = await dependencies.provider.request({
            messages: session.messages(),
            tools: dependencies.runtime.list(),
          })
          assertLlmResponse(response)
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
            await emitAndRecord('tool.called', {
              runId,
              sessionId: session.id,
              name: call.name,
            })
            const execution = await dependencies.runtime.execute(call)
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
        outcome ??= { status: 'max-steps-reached' }
      } catch (error) {
        outcome = {
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }
      }

      const completedAt = new Date().toISOString()
      let result: AgentRunResult
      if (outcome.status === 'completed') {
        await emitAndRecord('agent.completed', {
          runId,
          sessionId: session.id,
          steps,
          answer: outcome.answer,
        })
        result = {
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'completed',
          steps,
          answer: outcome.answer,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      } else if (outcome.status === 'failed') {
        await emitAndRecord('agent.failed', {
          runId,
          sessionId: session.id,
          error: outcome.error,
        })
        result = {
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'failed',
          steps,
          error: outcome.error,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      } else {
        result = {
          runId,
          sessionId: session.id,
          startedAt,
          completedAt,
          status: 'max-steps-reached',
          steps,
          toolCalls: [...recordedToolCalls],
          events: [...recordedEvents],
        }
      }

      session.appendRun(result)
      return result
    },
  }
}

type AgentOutcome =
  | { readonly status: 'completed'; readonly answer: string }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'max-steps-reached' }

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
    if (candidate.content !== undefined && typeof candidate.content !== 'string') {
      throw new Error('provider returned an invalid tool-calls response')
    }
    if (!candidate.toolCalls.every(isToolCall)) {
      throw new Error('provider returned an invalid tool-calls response')
    }
    return
  }
  throw new Error('provider returned an invalid response')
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
