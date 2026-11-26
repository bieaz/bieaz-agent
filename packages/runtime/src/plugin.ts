import type { Context } from './context.js'

export interface Plugin {
  readonly name: string
  readonly dependencies?: readonly string[]
  install(context: Context): void | Promise<void>
  dispose?(context: Context): void | Promise<void>
}

export interface DefinePluginOptions {
  readonly dependencies?: readonly string[]
  readonly dispose?: (context: Context) => void | Promise<void>
}

export function definePlugin(
  name: string,
  install: (context: Context) => void | Promise<void>,
  options: DefinePluginOptions = {},
): Plugin {
  const plugin: Plugin = {
    name,
    ...(options.dependencies !== undefined ? { dependencies: options.dependencies } : {}),
    install(context) {
      return install(context)
    },
    ...(options.dispose !== undefined
      ? { dispose: (context: Context) => options.dispose?.(context) }
      : {}),
  }
  return plugin
}

export async function installPlugins(context: Context, plugins: readonly Plugin[]): Promise<void> {
  const byName = new Map<string, Plugin>()
  for (const plugin of plugins) {
    if (byName.has(plugin.name)) {
      throw new Error(`duplicate plugin: ${plugin.name}`)
    }
    byName.set(plugin.name, plugin)
  }

  for (const plugin of plugins) {
    for (const dependency of plugin.dependencies ?? []) {
      if (!byName.has(dependency) && !context.isInstalled(dependency)) {
        throw new Error(`missing plugin dependency: ${dependency}`)
      }
    }
  }

  const resolved = topoSort(plugins, byName)
  for (const plugin of resolved) {
    await context.use(plugin)
  }
}

function topoSort(plugins: readonly Plugin[], byName: Map<string, Plugin>): readonly Plugin[] {
  const indegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()

  for (const plugin of plugins) {
    indegree.set(plugin.name, 0)
    outgoing.set(plugin.name, [])
  }

  for (const plugin of plugins) {
    for (const dependency of plugin.dependencies ?? []) {
      if (!indegree.has(dependency)) {
        continue
      }
      indegree.set(plugin.name, (indegree.get(plugin.name) ?? 0) + 1)
      outgoing.set(dependency, [...(outgoing.get(dependency) ?? []), plugin.name])
    }
  }

  const ready = plugins
    .filter((plugin) => (indegree.get(plugin.name) ?? 0) === 0)
    .map((plugin) => plugin.name)
  const sorted: string[] = []

  while (ready.length > 0) {
    const name = ready.shift()
    if (name === undefined) {
      break
    }
    sorted.push(name)
    for (const dependent of outgoing.get(name) ?? []) {
      const value = (indegree.get(dependent) ?? 0) - 1
      indegree.set(dependent, value)
      if (value === 0) {
        ready.push(dependent)
      }
    }
  }

  if (sorted.length !== plugins.length) {
    const unresolved = plugins.map((plugin) => plugin.name).filter((name) => !sorted.includes(name))
    throw new Error(`plugin dependency cycle: ${unresolved.join(', ')}`)
  }

  return sorted
    .map((name) => byName.get(name))
    .filter((plugin): plugin is Plugin => plugin !== undefined)
}
