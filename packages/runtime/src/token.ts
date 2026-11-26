export interface ServiceToken<T> {
  readonly key: string
  readonly __serviceType?: T
}

export function createServiceToken<T>(key: string): ServiceToken<T> {
  return { key }
}
