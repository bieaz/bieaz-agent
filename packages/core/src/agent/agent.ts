import type { AssistantMessage } from '../session/index.js'
import type { Provider } from '../llm.js'
import type { ToolCall, ToolExecutor, ToolRegistry } from '../tools/index.js'
import type { AgentEventDispatcher } from '../events.js'
import type { RunRecord, Session } from '../session/index.js'
import type { AgentStatus } from '../session/types.js'

export interface AgentRunOptions {
  readonly maxSteps?: number
}

export interface AgentRunResult extends RunRecord {
  readonly answer: string
  readonly toolCalls: readonly ToolCall[]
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
      let steps = 0
      let answer = ''
      const toolCalls: ToolCall[] = []
      await dependencies.events.emit('agent.started', { sessionId: session.id, input })
      const systemPrompt = dependencies.systemPrompt ?? 'You are a helpful agent.'
      const hasSystemMessage = session.messages().some((message) => message.role === 'system')
      if (!hasSystemMessage) {
        session.appendMessage({ role: 'system', content: systemPrompt })
      }
      session.appendMessage({ role: 'user', content: input })
      try {
        while (steps < maxSteps) {
          steps++
          await dependencies.events.emit('agent.step', { sessionId: session.id, step: steps })
          const response = await dependencies.provider.request({
            systemPrompt,
            messages: session.messages(),
            tools: dependencies.registry.list(),
          })
          if (response.type === 'final') {
            answer = response.content
            const message: AssistantMessage = { role: 'assistant', content: answer }
            session.appendMessage(message)
            const status: AgentStatus = 'completed'
            const result: AgentRunResult = { status, steps, answer, toolCalls }
            session.appendRun(result)
            await dependencies.events.emit('agent.completed', {
              sessionId: session.id,
              steps,
              answer,
            })
            return result
          }
          const assistant: AssistantMessage = {
            role: 'assistant',
            content: response.content ?? '',
            toolCalls: response.toolCalls,
          }
          session.appendMessage(assistant)
          for (const call of response.toolCalls) {
            toolCalls.push(call)
            await dependencies.events.emit('tool.called', {
              sessionId: session.id,
              name: call.name,
            })
            const execution = await dependencies.executor.execute(call)
            session.appendMessage({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: execution.result.content,
              isError: execution.result.isError === true,
            })
            await dependencies.events.emit(
              execution.result.isError ? 'tool.failed' : 'tool.completed',
              {
                sessionId: session.id,
                name: call.name,
                durationMs: execution.durationMs,
              },
            )
          }
        }
        const status: AgentStatus = 'max-steps-reached'
        const result: AgentRunResult = { status, steps, answer: '', toolCalls }
        session.appendRun(result)
        return result
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const status: AgentStatus = 'failed'
        const result: AgentRunResult = { status, steps, answer: '', toolCalls, error: message }
        session.appendRun(result)
        await dependencies.events.emit('agent.failed', { sessionId: session.id, error: message })
        return result
      }
    },
  }
}
