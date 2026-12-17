import type { WebFetchDiagnostics } from './types.js'

export type WebFetchErrorCode =
  | 'invalid-url'
  | 'unsafe-address'
  | 'timeout'
  | 'too-many-redirects'
  | 'redirect-missing-location'
  | 'unsupported-content-type'
  | 'response-too-large'
  | 'network-error'
  | 'parse-error'
  | 'http-error'
  | 'empty-body'

export class WebFetchError extends Error {
  readonly code: WebFetchErrorCode
  readonly diagnostics?: WebFetchDiagnostics

  constructor(
    code: WebFetchErrorCode,
    message: string,
    options?: ErrorOptions & { readonly diagnostics?: WebFetchDiagnostics },
  ) {
    super(message, options)
    this.name = 'WebFetchError'
    this.code = code
    if (options?.diagnostics !== undefined) {
      this.diagnostics = options.diagnostics
    }
  }
}
