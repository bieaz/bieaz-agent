import type { Plugin } from './plugin.js'
import type { EventDispatcher, EventMap } from './events.js'
import type { ServiceToken } from './token.js'

export interface Context {
  readonly events: EventDispatcher<EventMap>
  set<T>(token: ServiceToken<T>, value: T): void
  set(key: string, value: unknown): void
  get<T>(token: ServiceToken<T>): T | undefined
  get<T>(key: string): T | undefined
  require<T>(token: ServiceToken<T>): T
  require<T>(key: string): T
  has(key: string | ServiceToken<unknown>): boolean
  onDispose(callback: () => void | Promise<void>): void
  use(plugin: Plugin): Promise<void>
  isInstalled(name: string): boolean
  dispose(): Promise<void>
}

interface PluginRecord {
  readonly plugin: Plugin
  readonly services: Set<string>
  readonly disposables: Array<() => void | Promise<void>>
}

export function createContext(events: EventDispatcher<EventMap>): Context {
  const services = new Map<string, unknown>()
  const pluginRecords: PluginRecord[] = []
  const installed = new Set<string>()
  let installing: PluginRecord | undefined
  let disposed = false

  const keyOf = (key: string | ServiceToken<unknown>): string =>
    typeof key === 'string' ? key : key.key

  const context: Context = {
    events,
    set<T>(key: string | ServiceToken<T>, value: T): void {
      if (disposed) {
        throw new Error('context is disposed')
      }
      const serviceKey = keyOf(key)
      if (services.has(serviceKey)) {
        throw new Error(`service already registered: ${serviceKey}`)
      }
      services.set(serviceKey, value)
      if (installing) {
        installing.services.add(serviceKey)
      }
    },
    get(key) {
      return services.get(keyOf(key)) as never
    },
    require(key) {
      const value = services.get(keyOf(key))
      if (value === undefined) {
        throw new Error(`service not found: ${keyOf(key)}`)
      }
      return value as never
    },
    has(key) {
      return services.has(keyOf(key))
    },
    onDispose(callback) {
      if (disposed) {
        throw new Error('context is disposed')
      }
      if (!installing) {
        throw new Error('onDispose may only be called while a plugin is installing')
      }
      installing.disposables.push(callback)
    },
    async use(plugin) {
      if (disposed) {
        throw new Error('context is disposed')
      }
      if (installed.has(plugin.name)) {
        throw new Error(`plugin already installed: ${plugin.name}`)
      }

      const record: PluginRecord = { plugin, services: new Set(), disposables: [] }
      installing = record
      try {
        await plugin.install(context)
        installed.add(plugin.name)
        pluginRecords.push(record)
      } catch (error) {
        await rollback(record)
        throw error
      } finally {
        installing = undefined
      }
    },
    isInstalled(name) {
      return installed.has(name)
    },
    async dispose() {
      if (disposed) {
        return
      }
      disposed = true

      for (const record of [...pluginRecords].reverse()) {
        await runPluginDispose(record)
      }

      pluginRecords.length = 0
      services.clear()
      installed.clear()
    },
  }

  async function rollback(record: PluginRecord): Promise<void> {
    for (const dispose of [...record.disposables].reverse()) {
      await dispose()
    }
    if (record.plugin.dispose) {
      await record.plugin.dispose(context)
    }
    for (const serviceKey of record.services) {
      services.delete(serviceKey)
    }
  }

  async function runPluginDispose(record: PluginRecord): Promise<void> {
    if (record.plugin.dispose) {
      await record.plugin.dispose(context)
    }
    for (const dispose of [...record.disposables].reverse()) {
      await dispose()
    }
  }

  return context
}
