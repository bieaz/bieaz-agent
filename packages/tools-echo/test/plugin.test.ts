import { describe, expect, it } from 'vitest'
import { createEventDispatcher, createContext } from '@crawler-agent/runtime/index.js'
import {
  createToolExecutor,
  createToolRegistry,
  toolRegistryToken,
} from '@crawler-agent/core/index.js'
import { echoPreset } from '../src/index.js'

describe('echo preset', () => {
  it('registers an echo tool through the runtime context', async () => {
    const context = createContext(createEventDispatcher())
    const registry = createToolRegistry()
    context.set(toolRegistryToken, registry)
    await context.use(echoPreset())

    expect(registry.get('echo')).toBeDefined()

    const execution = await createToolExecutor(registry).execute({
      id: 'call-1',
      name: 'echo',
      arguments: { message: 'hello' },
    })
    expect(execution.result.content).toBe('hello')
    expect(execution.result.isError).toBeUndefined()
  })

  it('rejects blank messages', async () => {
    const context = createContext(createEventDispatcher())
    const registry = createToolRegistry()
    context.set(toolRegistryToken, registry)
    await context.use(echoPreset())

    const execution = await createToolExecutor(registry).execute({
      id: 'call-2',
      name: 'echo',
      arguments: { message: '   ' },
    })
    expect(execution.result.isError).toBe(true)
    expect(execution.result.content).toBe('message must not be blank')
  })
})
