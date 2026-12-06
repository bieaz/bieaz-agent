export type WebFetchErrorCode =
  | 'invalid-url'
  | 'unsafe-address'
  | 'timeout'
  | 'too-many-redirects'
  | 'redirect-missing-location'
  | 'unsupported-content-type'
  | 'response-too-large'
  | 'network-error'

export class WebFetchError extends Error {
  readonly code: WebFetchErrorCode

  constructor(code: WebFetchErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WebFetchError'
    this.code = code
  }
}
