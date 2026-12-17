import { describe, expect, it } from 'vitest'
import {
  ProviderRequestError,
  createAgentLoop,
  createSession,
  createToolRegistry,
  createToolRuntime,
} from '../src/index.js'
import type {
  AgentEventMap,
  Provider,
  ProviderStreamEvent,
  StreamingProvider,
} from '../src/index.js'
import { createEventDispatcher } from '@crawler-agent/runtime/index.js'

const retryPolicy = {
  maxAttempts: 3,
  requestTimeoutMs: 25,
  baseDelayMs: 1,
  maxDelayMs: 1,
  totalBudgetMs: 100,
  jitter: 'none',
} as const

function createLoop(provider: Provider, events = createEventDispatcher<AgentEventMap>()) {
  return createAgentLoop({
    provider,
    runtime: createToolRuntime(createToolRegistry()),
    events,
  })
}

describe('agent provider retries', () => {
  it('does not call the provider when an attempt.started listener cancels the run', async () => {
    const controller = new AbortController()
    const events = createEventDispatcher<AgentEventMap>()
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        return { type: 'final', content: 'must not run' }
      },
    }
    events.on('provider.attempt.started', () => {
      controller.abort('user')
    })

    const result = await createLoop(provider, events).run(
      createSession('retry-cancel-before-request'),
      'run',
      {
        runId: 'retry-cancel-before-request-run',
        signal: controller.signal,
        providerRetry: retryPolicy,
      },
    )

    expect(calls).toBe(0)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        steps: 1,
      }),
    )
    expect(result.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'agent.cancelled',
    ])
  })

  it('does not schedule a retry when an attempt.failed listener cancels the run', async () => {
    const controller = new AbortController()
    const events = createEventDispatcher<AgentEventMap>()
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        throw new ProviderRequestError('temporary provider failure', {
          code: 'server-error',
          retryable: true,
        })
      },
    }
    events.on('provider.attempt.failed', () => {
      controller.abort('user')
    })

    const result = await createLoop(provider, events).run(
      createSession('retry-cancel-after-failure'),
      'run',
      {
        runId: 'retry-cancel-after-failure-run',
        signal: controller.signal,
        providerRetry: { ...retryPolicy, baseDelayMs: 100, maxDelayMs: 100 },
      },
    )

    expect(calls).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
      }),
    )
    expect(result.events?.filter((event) => event.type === 'provider.retry.scheduled')).toEqual([])
  })

  it('does not complete the run when an attempt.completed listener cancels it', async () => {
    const controller = new AbortController()
    const events = createEventDispatcher<AgentEventMap>()
    const provider: Provider = {
      async request() {
        return { type: 'final', content: 'must not complete' }
      },
    }
    events.on('provider.attempt.completed', () => {
      controller.abort('user')
    })

    const result = await createLoop(provider, events).run(
      createSession('retry-cancel-after-response'),
      'run',
      {
        runId: 'retry-cancel-after-response-run',
        signal: controller.signal,
        providerRetry: retryPolicy,
      },
    )

    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        steps: 1,
      }),
    )
    expect(result).not.toHaveProperty('answer')
    expect(result.events?.map((event) => event.type)).toEqual([
      'agent.started',
      'agent.step',
      'provider.attempt.started',
      'provider.attempt.completed',
      'agent.cancelled',
    ])
  })

  it('retries retryable provider failures within the same run and records attempts', async () => {
    let calls = 0
    const provider: Provider = {
      async request(_request, options) {
        calls++
        expect(options?.timeoutMs).toBe(25)
        if (calls < 3) {
          throw new ProviderRequestError('temporary provider failure', {
            code: 'server-error',
            retryable: true,
            httpStatus: 503,
          })
        }
        return { type: 'final', content: 'recovered' }
      },
    }

    const result = await createLoop(provider).run(createSession('retry-success'), 'run', {
      runId: 'retry-success-run',
      providerRetry: retryPolicy,
    })

    expect(result.status).toBe('completed')
    expect(result.answer).toBe('recovered')
    expect(calls).toBe(3)

    const attemptEvents = result.events?.filter((event) => event.type.startsWith('provider.'))
    expect(attemptEvents?.map((event) => event.type)).toEqual([
      'provider.attempt.started',
      'provider.attempt.failed',
      'provider.retry.scheduled',
      'provider.attempt.started',
      'provider.attempt.failed',
      'provider.retry.scheduled',
      'provider.attempt.started',
      'provider.attempt.completed',
    ])
    expect(attemptEvents?.[1]?.payload).toEqual(
      expect.objectContaining({
        attempt: 1,
        maxAttempts: 3,
        errorCode: 'server-error',
        retryable: true,
        httpStatus: 503,
      }),
    )
    expect(attemptEvents?.[2]?.payload).toEqual(
      expect.objectContaining({
        attempt: 1,
        nextAttempt: 2,
        retryDelayMs: 1,
      }),
    )
  })

  it('keeps provider deltas and usage isolated by attempt id across retries', async () => {
    let streamCall = 0
    const provider: StreamingProvider = {
      async request() {
        throw new Error('request should not be used by a streaming provider')
      },
      async *stream(): AsyncIterable<ProviderStreamEvent> {
        streamCall++
        if (streamCall === 1) {
          yield { type: 'text-delta', delta: 'discarded' }
          throw new ProviderRequestError('stream timed out', {
            code: 'timeout',
            retryable: true,
          })
        }
        yield { type: 'text-delta', delta: 'recovered' }
        yield {
          type: 'usage',
          usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
        }
      },
    }

    const result = await createLoop(provider).run(createSession('retry-attempt-id'), 'run', {
      runId: 'retry-attempt-id-run',
      taskId: 'retry-attempt-task',
      providerRetry: retryPolicy,
    })

    expect(result.status).toBe('completed')
    expect(result.answer).toBe('recovered')
    const providerEvents =
      result.events?.filter((event) => event.type.startsWith('provider.')) ?? []
    expect(providerEvents.map((event) => event.type)).toEqual([
      'provider.attempt.started',
      'provider.attempt.failed',
      'provider.retry.scheduled',
      'provider.attempt.started',
      'provider.attempt.usage',
      'provider.attempt.completed',
    ])
    const firstAttemptId = (providerEvents[0]?.payload as { attemptId?: string }).attemptId
    const failedAttemptId = (providerEvents[1]?.payload as { attemptId?: string }).attemptId
    const retryAttemptId = (providerEvents[2]?.payload as { attemptId?: string }).attemptId
    const secondAttemptId = (providerEvents[3]?.payload as { attemptId?: string }).attemptId
    const usageAttemptId = (providerEvents[4]?.payload as { attemptId?: string }).attemptId
    const completedAttemptId = (providerEvents[5]?.payload as { attemptId?: string }).attemptId

    expect(firstAttemptId).toEqual(expect.any(String))
    expect(failedAttemptId).toBe(firstAttemptId)
    expect(retryAttemptId).toBe(firstAttemptId)
    expect(secondAttemptId).toEqual(expect.any(String))
    expect(secondAttemptId).not.toBe(firstAttemptId)
    expect(usageAttemptId).toBe(secondAttemptId)
    expect(completedAttemptId).toBe(secondAttemptId)

    const deltas = result.events?.filter((event) => event.type === 'agent.delta') ?? []
    expect(deltas.map((event) => (event.payload as { attemptId?: string }).attemptId)).toEqual([
      firstAttemptId,
      secondAttemptId,
    ])
    expect(providerEvents.every((event) => event.taskId === 'retry-attempt-task')).toBe(true)
  })

  it('does not retry an authentication failure and exposes structured terminal error metadata', async () => {
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        throw new ProviderRequestError('invalid API key', {
          code: 'authentication',
          retryable: false,
          httpStatus: 401,
        })
      },
    }

    const result = await createLoop(provider).run(createSession('retry-auth'), 'run', {
      runId: 'retry-auth-run',
      providerRetry: retryPolicy,
    })

    expect(calls).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: 'invalid API key',
        errorCode: 'authentication',
        retryable: false,
        attempts: 1,
      }),
    )
    expect(result.events?.filter((event) => event.type === 'provider.retry.scheduled')).toEqual([])
    expect(result.events?.find((event) => event.type === 'agent.failed')?.payload).toEqual(
      expect.objectContaining({
        error: 'invalid API key',
        errorCode: 'authentication',
        retryable: false,
        attempts: 1,
      }),
    )
  })

  it('stops at the configured maximum number of attempts', async () => {
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        throw new ProviderRequestError('provider unavailable', {
          code: 'server-error',
          retryable: true,
          httpStatus: 503,
        })
      },
    }

    const result = await createLoop(provider).run(createSession('retry-exhausted'), 'run', {
      runId: 'retry-exhausted-run',
      providerRetry: { ...retryPolicy, maxAttempts: 2 },
    })

    expect(calls).toBe(2)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'server-error',
        retryable: true,
        attempts: 2,
      }),
    )
    expect(result.events?.filter((event) => event.type === 'agent.step')).toHaveLength(1)
  })

  it('cancels during retry backoff without starting another provider attempt', async () => {
    const controller = new AbortController()
    const events = createEventDispatcher<AgentEventMap>()
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        throw new ProviderRequestError('temporary provider failure', {
          code: 'timeout',
          retryable: true,
        })
      },
    }
    events.on('provider.retry.scheduled', () => {
      controller.abort('user')
    })

    const result = await createLoop(provider, events).run(createSession('retry-cancel'), 'run', {
      runId: 'retry-cancel-run',
      signal: controller.signal,
      providerRetry: { ...retryPolicy, baseDelayMs: 100, maxDelayMs: 100, totalBudgetMs: 1000 },
    })

    expect(calls).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: 'user',
        steps: 1,
      }),
    )
    expect(result).not.toHaveProperty('error')
  })

  it('does not schedule another attempt when the retry delay exceeds the total budget', async () => {
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        throw new ProviderRequestError('temporary provider failure', {
          code: 'server-error',
          retryable: true,
        })
      },
    }

    const result = await createLoop(provider).run(createSession('retry-budget'), 'run', {
      runId: 'retry-budget-run',
      providerRetry: {
        ...retryPolicy,
        maxAttempts: 3,
        baseDelayMs: 50,
        maxDelayMs: 50,
        totalBudgetMs: 1,
      },
    })

    expect(calls).toBe(1)
    expect(result).toEqual(
      expect.objectContaining({
        status: 'failed',
        errorCode: 'server-error',
        retryable: true,
        attempts: 1,
      }),
    )
    expect(result.events?.filter((event) => event.type === 'provider.retry.scheduled')).toEqual([])
  })

  it('uses Retry-After instead of the exponential backoff delay', async () => {
    let calls = 0
    const provider: Provider = {
      async request() {
        calls++
        if (calls === 1) {
          throw new ProviderRequestError('rate limited', {
            code: 'rate-limit',
            retryable: true,
            httpStatus: 429,
            retryAfterMs: 1,
          })
        }
        return { type: 'final', content: 'recovered' }
      },
    }

    const result = await createLoop(provider).run(createSession('retry-after'), 'run', {
      runId: 'retry-after-run',
      providerRetry: {
        ...retryPolicy,
        baseDelayMs: 100,
        maxDelayMs: 100,
        totalBudgetMs: 1_000,
      },
    })

    expect(result.status).toBe('completed')
    expect(
      result.events?.find((event) => event.type === 'provider.retry.scheduled')?.payload,
    ).toEqual(
      expect.objectContaining({
        retryDelayMs: 1,
        errorCode: 'rate-limit',
        httpStatus: 429,
      }),
    )
  })
})
