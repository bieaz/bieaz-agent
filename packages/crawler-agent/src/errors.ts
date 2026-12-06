export type CrawlerPolicyErrorCode = 'invalid-url' | 'invalid-task' | 'out-of-scope'

export class CrawlerPolicyError extends Error {
  readonly code: CrawlerPolicyErrorCode

  constructor(code: CrawlerPolicyErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CrawlerPolicyError'
    this.code = code
  }
}

export class CrawlerTaskError extends Error {
  readonly code = 'invalid-task'

  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CrawlerTaskError'
  }
}

export class CrawlerScopeError extends CrawlerPolicyError {
  constructor(message: string) {
    super('out-of-scope', message)
    this.name = 'CrawlerScopeError'
  }
}
