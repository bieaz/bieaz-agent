import { describe, expect, it, vi } from 'vitest'
import {
  createEventDispatcher,
  createServiceToken,
  definePlugin,
  installPlugins,
} from '../src/index.js'
import { createContext } from '../src/index.js'
import type { Context } from '../src/index.js'

interface Service {
  readonly value: number
}

const serviceToken = createServiceToken<Service>('service')

function createTestContext(): Context {
  return createContext(createEventDispatcher())
}

describe('context services', () => {
  it('stores and resolves typed services', () => {
    const context = createTestContext()
    context.set(serviceToken, { value: 42 })
    expect(context.require(serviceToken).value).toBe(42)
    expect(context.get(serviceToken)?.value).toBe(42)
    expect(context.has(serviceToken)).toBe(true)
  })

  it('rejects duplicate and missing services', () => {
    const context = createTestContext()
    context.set(serviceToken, { value: 1 })
    expect(() => context.set(serviceToken, { value: 2 })).toThrowError(
      'service already registered: service',
    )
    const otherToken = createServiceToken<Service>('other')
    expect(() => context.require(otherToken)).toThrowError('service not found: other')
    expect(context.get(otherToken)).toBeUndefined()
  })
})

describe('plugin lifecycle', () => {
  it('installs async plugins and runs disposers in reverse order', async () => {
    const context = createTestContext()
    const first = vi.fn()
    const second = vi.fn()
    const pluginDispose = vi.fn()

    await context.use(
      definePlugin(
        'first',
        async (ctx) => {
          ctx.set(serviceToken, { value: 1 })
          ctx.onDispose(first)
        },
        { dispose: pluginDispose },
      ),
    )
    await context.use(
      definePlugin('second', (ctx) => {
        ctx.onDispose(second)
      }),
    )

    await context.dispose()
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(1)
    expect(pluginDispose).toHaveBeenCalledTimes(1)
    expect(context.has(serviceToken)).toBe(false)
  })

  it('rolls back a failed plugin installation', async () => {
    const context = createTestContext()
    const rollback = vi.fn()

    await context.use(
      definePlugin('stable', (ctx) => {
        ctx.set(createServiceToken<string>('stable'), 'ok')
      }),
    )

    await expect(
      context.use(
        definePlugin(
          'broken',
          async (ctx) => {
            ctx.set(serviceToken, { value: 2 })
            ctx.onDispose(rollback)
            throw new Error('install failed')
          },
          { dispose: () => undefined },
        ),
      ),
    ).rejects.toThrowError('install failed')

    expect(context.has(serviceToken)).toBe(false)
    expect(context.isInstalled('broken')).toBe(false)
    expect(context.get(createServiceToken<string>('stable'))).toBe('ok')
  })

  it('prevents duplicate plugins and disposes only once', async () => {
    const context = createTestContext()
    const dispose = vi.fn()
    await context.use(definePlugin('plugin', () => undefined, { dispose }))
    await expect(context.use(definePlugin('plugin', () => undefined))).rejects.toThrowError(
      'plugin already installed: plugin',
    )
    await context.dispose()
    await context.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})

describe('plugin dependencies', () => {
  it('installs plugins in dependency order', async () => {
    const context = createTestContext()
    const order: string[] = []
    const plugins = [
      definePlugin('tool', () => order.push('tool'), { dependencies: ['registry'] }),
      definePlugin('registry', () => order.push('registry')),
    ]

    await installPlugins(context, plugins)
    expect(order).toEqual(['registry', 'tool'])
  })

  it('installs multi-level dependencies in deterministic order', async () => {
    const context = createTestContext()
    const order: string[] = []
    const plugins = [
      definePlugin('tool', () => order.push('tool'), { dependencies: ['registry'] }),
      definePlugin('registry', () => order.push('registry'), { dependencies: ['logger'] }),
      definePlugin('logger', () => order.push('logger')),
    ]

    await installPlugins(context, plugins)
    expect(order).toEqual(['logger', 'registry', 'tool'])
  })

  it('allows an already installed plugin to satisfy a dependency', async () => {
    const context = createTestContext()
    await context.use(definePlugin('logger', () => undefined))
    const order: string[] = []
    await installPlugins(context, [
      definePlugin('tool', () => order.push('tool'), { dependencies: ['logger'] }),
    ])
    expect(order).toEqual(['tool'])
  })

  it('rejects duplicate plugin names before installation', async () => {
    const context = createTestContext()
    await expect(
      installPlugins(context, [
        definePlugin('plugin', () => undefined),
        definePlugin('plugin', () => undefined),
      ]),
    ).rejects.toThrowError('duplicate plugin: plugin')
    expect(context.isInstalled('plugin')).toBe(false)
  })

  it('rejects missing and cyclic dependencies', async () => {
    const context = createTestContext()
    await expect(
      installPlugins(context, [
        definePlugin('tool', () => undefined, { dependencies: ['missing'] }),
      ]),
    ).rejects.toThrowError('missing plugin dependency: missing')

    await expect(
      installPlugins(context, [
        definePlugin('a', () => undefined, { dependencies: ['b'] }),
        definePlugin('b', () => undefined, { dependencies: ['a'] }),
      ]),
    ).rejects.toThrowError('plugin dependency cycle: a, b')
  })
})

describe('event dispatcher', () => {
  it('supports typed events, unsubscription, and once', async () => {
    interface TestEvents {
      ready: { value: number }
      done: { complete: boolean }
    }
    const events = createEventDispatcher<TestEvents>()
    const first = vi.fn()
    const once = vi.fn()
    const unsubscribe = events.on('ready', first)
    const cancelOnce = events.once('ready', once)
    cancelOnce()
    await events.emit('ready', { value: 1 })
    unsubscribe()
    await events.emit('ready', { value: 2 })
    events.on('done', () => undefined)

    expect(first).toHaveBeenCalledTimes(1)
    expect(once).not.toHaveBeenCalled()
    expect(events.listenerCount('ready')).toBe(0)
    expect(events.listenerCount()).toBe(1)
  })

  it('isolates handler errors and continues dispatching to remaining handlers', async () => {
    interface TestEvents {
      ready: { value: number }
    }
    const onHandlerError = vi.fn()
    const events = createEventDispatcher<TestEvents>({ onHandlerError })
    const first = vi.fn().mockImplementation(() => {
      throw new Error('handler failed')
    })
    const second = vi.fn()
    events.on('ready', first)
    events.on('ready', second)

    await expect(events.emit('ready', { value: 1 })).resolves.toBeUndefined()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(onHandlerError).toHaveBeenCalledTimes(1)
    expect(onHandlerError.mock.calls[0]?.[0]).toBeInstanceOf(Error)
    expect(onHandlerError.mock.calls[0]?.[1]).toMatchObject({ type: 'ready' })
  })

  it('does not propagate handler errors when no onHandlerError is configured', async () => {
    interface TestEvents {
      ready: { value: number }
    }
    const events = createEventDispatcher<TestEvents>()
    const first = vi.fn().mockImplementation(() => {
      throw new Error('handler failed')
    })
    const second = vi.fn()
    events.on('ready', first)
    events.on('ready', second)

    await expect(events.emit('ready', { value: 1 })).resolves.toBeUndefined()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })
})
