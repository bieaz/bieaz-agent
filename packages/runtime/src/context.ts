import type { Plugin } from './plugin.js'
import type { EventDispatcher } from './events.js'

export interface Context {
  readonly events: EventDispatcher
  set<T>(key: string, value: T): void
  get<T>(key: string): T | undefined
  require<T>(key: string): T
  has(key: string): boolean
  use(plugin: Plugin): void
  dispose(): void
}

export function createContext(events: EventDispatcher): Context {
  const services = new Map<string, unknown>()
  const disposables: Array<() => void> = []
  const installed = new Set<string>()

  const context: Context = {
    events,
    set(key, value) {
      if (services.has(key)) {
        throw new Error(`service already registered: ${key}`)
      }
      services.set(key, value)
    },
    get<T>(key: string) {
      return services.get(key) as T | undefined
    },
    require<T>(key: string) {
      const value = services.get(key)
      if (value === undefined) {
        throw new Error(`service not found: ${key}`)
      }
      return value as T
    },
    has(key) {
      return services.has(key)
    },
    use(plugin) {
      if (installed.has(plugin.name)) {
        throw new Error(`plugin already installed: ${plugin.name}`)
      }
      plugin.install(context)
      installed.add(plugin.name)
    },
    dispose() {
      for (const dispose of [...disposables].reverse()) {
        dispose()
      }
      disposables.length = 0
      services.clear()
      installed.clear()
    },
  }

  return context
}
