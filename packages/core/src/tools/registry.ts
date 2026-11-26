import type { ToolDefinition } from './types.js'

export interface ToolRegistry {
  register(tool: ToolDefinition): void
  get(name: string): ToolDefinition | undefined
  require(name: string): ToolDefinition
  list(): readonly ToolDefinition[]
}

export function createToolRegistry(): ToolRegistry {
  const tools = new Map<string, ToolDefinition>()

  return {
    register(tool) {
      if (tools.has(tool.name)) {
        throw new Error(`tool already registered: ${tool.name}`)
      }
      tools.set(tool.name, tool)
    },
    get(name) {
      return tools.get(name)
    },
    require(name) {
      const tool = tools.get(name)
      if (!tool) {
        throw new Error(`tool not found: ${name}`)
      }
      return tool
    },
    list() {
      return [...tools.values()]
    },
  }
}
