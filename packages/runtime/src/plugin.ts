import type { Context } from './context.js'

export interface Plugin {
  readonly name: string
  install(context: Context): void
}

export function definePlugin(name: string, install: (context: Context) => void): Plugin {
  return {
    name,
    install(context) {
      install(context)
    },
  }
}
