import { createServiceToken } from '@crawler-agent/runtime/index.js'
import type { ServiceToken } from '@crawler-agent/runtime/index.js'
import type { ToolRegistry } from './tools/index.js'

export const toolRegistryToken: ServiceToken<ToolRegistry> =
  createServiceToken<ToolRegistry>('toolRegistry')
