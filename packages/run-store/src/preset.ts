import { createServiceToken, definePlugin } from '@crawler-agent/runtime/index.js'
import type { Plugin, ServiceToken } from '@crawler-agent/runtime/index.js'
import type { RunStore } from './types.js'

export interface RunStorePresetOptions {
  readonly store: RunStore
}

export const runStoreToken: ServiceToken<RunStore> = createServiceToken<RunStore>('runStore')

export function runStorePreset(options: RunStorePresetOptions): Plugin {
  return definePlugin('run-store', (context) => {
    context.set(runStoreToken, options.store)
  })
}
