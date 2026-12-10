import { describe, expect, it } from 'vitest'
import type { Provider, ProviderRequestOptions } from '@crawler-agent/core/index.js'
import { ProviderRequestError } from '@crawler-agent/llm/index.js'
import { createMiniHarness } from '../src/index.js'

describe('mini harness provider retry policy', () => {
  it('passes the per-run provider retry policy and request timeout to the agent loop', async () => {
    let calls = 0
    let requestOptions: ProviderRequestOptions | undefined
    const provider: Provider = {
      async request(_request, options) {
        calls++
        requestOptions = options
        throw new ProviderRequestError('provider unavailable', {
          code: 'server-error',
          retryable: true,
          httpStatus: 503,
        })
      },
    }
    const harness = await createMiniHarness({ provider })

    try {
      const result = await harness.run('retry with the configured policy', {
        timeoutMs: 100,
        providerRetry: {
          maxAttempts: 1,
          requestTimeoutMs: 7,
          baseDelayMs: 0,
          maxDelayMs: 0,
          totalBudgetMs: 50,
          jitter: 'none',
        },
      })

      expect(calls).toBe(1)
      expect(requestOptions?.timeoutMs).toBe(7)
      expect(result).toEqual(
        expect.objectContaining({
          status: 'failed',
          errorCode: 'server-error',
          retryable: true,
          attempts: 1,
        }),
      )
    } finally {
      await harness.dispose()
    }
  })
})
