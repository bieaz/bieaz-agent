import { canonicalizeToolUrl } from '@crawler-agent/core/index.js'
import type {
  ToolErrorCode,
  ToolRunState,
  ToolTerminationReason,
} from '@crawler-agent/core/index.js'
import type { WebFetchErrorCode } from './errors.js'
import type { WebFetchFailureKind } from './types.js'

export interface WebFetchFailureClassification {
  readonly failureKind: WebFetchFailureKind
  readonly retryable: boolean
  readonly actionHint: string
}

export interface RememberedFetchFailure extends WebFetchFailureClassification {
  readonly code: WebFetchErrorCode
  readonly statusCode?: number
}

const deterministicFailures = new WeakMap<ToolRunState, Map<string, RememberedFetchFailure>>()
const transientHostFailures = new WeakMap<ToolRunState, Map<string, number>>()

const HOST_COOLDOWN_THRESHOLD = 2

export interface HostFetchCooldown {
  readonly host: string
  readonly failures: number
  readonly actionHint: string
}

function urlHost(rawUrl: string): string | undefined {
  try {
    return new URL(rawUrl.trim()).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

export function rememberTransientFetchFailure(
  runState: ToolRunState | undefined,
  url: string,
  failure: RememberedFetchFailure,
): void {
  if (runState === undefined || failure.failureKind !== 'transient') return
  const host = urlHost(url)
  if (host === undefined) return
  let memory = transientHostFailures.get(runState)
  if (memory === undefined) {
    memory = new Map<string, number>()
    transientHostFailures.set(runState, memory)
  }
  memory.set(host, (memory.get(host) ?? 0) + 1)
}

export function getHostFetchCooldown(
  runState: ToolRunState | undefined,
  url: string,
): HostFetchCooldown | undefined {
  if (runState === undefined) return undefined
  const host = urlHost(url)
  if (host === undefined) return undefined
  const failures = transientHostFailures.get(runState)?.get(host) ?? 0
  if (failures < HOST_COOLDOWN_THRESHOLD) return undefined
  return {
    host,
    failures,
    actionHint: `Host ${host} failed ${String(failures)} times in this run and is cooled down. Use a different source or domain instead of retrying this host.`,
  }
}

export function classifyWebFetchFailure(
  code: WebFetchErrorCode,
  statusCode?: number,
): WebFetchFailureClassification {
  if (code === 'timeout' || code === 'network-error') {
    return {
      failureKind: 'transient',
      retryable: true,
      actionHint: 'Transient fetch failure; retry later within the run budget.',
    }
  }
  if (code === 'http-error') {
    if (
      statusCode === 408 ||
      statusCode === 425 ||
      statusCode === 429 ||
      (statusCode !== undefined && statusCode >= 500)
    ) {
      return {
        failureKind: 'transient',
        retryable: true,
        actionHint: `HTTP ${String(statusCode)} is retryable; retry within the run budget or try another source.`,
      }
    }
    return {
      failureKind: 'deterministic',
      retryable: false,
      actionHint: `HTTP ${String(statusCode ?? 'error')} is a deterministic failure; try another source.`,
    }
  }
  switch (code) {
    case 'unsupported-content-type':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint:
          'Content type is not supported; use search snippets, a structured endpoint, or an HTML mirror.',
      }
    case 'response-too-large':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint:
          'Do not retry with the same or smaller maxBytes; use extract_content on a section, search snippets, or a smaller source.',
      }
    case 'too-many-redirects':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'Redirect limit reached; try the final URL directly or another source.',
      }
    case 'invalid-url':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'The URL is invalid; fix the URL before retrying.',
      }
    case 'unsafe-address':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'The address is blocked by safety policy; use a public source.',
      }
    case 'redirect-missing-location':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'The server returned a redirect without a location; try another source.',
      }
    case 'parse-error':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'The response could not be parsed; try another format or source.',
      }
    case 'empty-body':
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'The page returned no content; try another source.',
      }
    default:
      return {
        failureKind: 'deterministic',
        retryable: false,
        actionHint: 'Fetch failed deterministically; try another source.',
      }
  }
}

export function getRememberedDeterministicFailure(
  runState: ToolRunState | undefined,
  url: string,
): RememberedFetchFailure | undefined {
  if (runState === undefined) {
    return undefined
  }
  return deterministicFailures.get(runState)?.get(canonicalizeToolUrl(url))
}

export function rememberDeterministicFailure(
  runState: ToolRunState | undefined,
  url: string,
  failure: RememberedFetchFailure,
): void {
  if (runState === undefined || failure.failureKind !== 'deterministic') {
    return
  }
  let memory = deterministicFailures.get(runState)
  if (memory === undefined) {
    memory = new Map<string, RememberedFetchFailure>()
    deterministicFailures.set(runState, memory)
  }
  memory.set(canonicalizeToolUrl(url), failure)
}

export function fetchFailureToolErrorCode(code: WebFetchErrorCode): ToolErrorCode {
  return code === 'timeout' ? 'timeout' : 'execution-error'
}

export function fetchFailureTerminationReason(code: WebFetchErrorCode): ToolTerminationReason {
  if (code === 'timeout') {
    return 'timeout'
  }
  if (code === 'response-too-large') {
    return 'size-limit'
  }
  return 'error'
}
