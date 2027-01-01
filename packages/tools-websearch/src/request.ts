export interface SearchJsonRequestOptions {
  readonly url: URL | string
  readonly init: RequestInit
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
  readonly maxAttempts?: number
}

const DEFAULT_SEARCH_TIMEOUT_MS = 15_000
const DEFAULT_MAX_ATTEMPTS = 2

export async function requestSearchJson<T>(options: SearchJsonRequestOptions): Promise<T> {
  const timeoutMs = normalizeTimeout(options.timeoutMs)
  const maxAttempts = normalizeMaxAttempts(options.maxAttempts)
  const fetchImpl = options.fetchImpl ?? fetch
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options.signal?.aborted) {
      throw new Error('search request aborted', { cause: options.signal.reason })
    }

    const controller = new AbortController()
    let timedOut = false
    const onExternalAbort = () => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', onExternalAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort(new Error('search request timeout'))
    }, timeoutMs)

    try {
      let response: Response
      try {
        response = await fetchImpl(options.url, {
          ...options.init,
          signal: controller.signal,
        })
      } catch (error) {
        if (options.signal?.aborted) {
          throw new Error('search request aborted', { cause: error })
        }
        if (timedOut) {
          throw new Error(`search request timed out after ${timeoutMs}ms`, { cause: error })
        }
        if (attempt < maxAttempts) {
          lastError = error
          continue
        }
        throw error
      }

      if (!response.ok) {
        const error = new Error(`search request failed: HTTP ${response.status}`)
        if (isRetryableStatus(response.status) && attempt < maxAttempts) {
          void response.body?.cancel().catch(() => undefined)
          lastError = error
          continue
        }
        void response.body?.cancel().catch(() => undefined)
        throw error
      }

      try {
        return (await response.json()) as T
      } catch (error) {
        if (options.signal?.aborted) {
          throw new Error('search request aborted', { cause: error })
        }
        if (timedOut) {
          throw new Error(`search request timed out after ${timeoutMs}ms`, { cause: error })
        }
        throw new Error('search response was not valid JSON', { cause: error })
      }
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onExternalAbort)
    }
  }

  throw lastError ?? new Error('search request failed')
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function normalizeTimeout(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return DEFAULT_SEARCH_TIMEOUT_MS
  }
  return Math.max(1, Math.floor(timeoutMs))
}

function normalizeMaxAttempts(maxAttempts: number | undefined): number {
  if (maxAttempts === undefined || !Number.isFinite(maxAttempts)) {
    return DEFAULT_MAX_ATTEMPTS
  }
  return Math.max(1, Math.min(DEFAULT_MAX_ATTEMPTS, Math.floor(maxAttempts)))
}
