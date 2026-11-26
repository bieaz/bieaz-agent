import { describe, expect, it } from 'vitest'
import { createEventDispatcher } from '../src/index.js'
import { createContext } from '../src/index.js'
import { definePlugin } from '../src/index.js'

describe('runtime', () => {
  it('installs plugins and resolves services', () => {
    const context = createContext(createEventDispatcher())
    context.use(
      definePlugin('example', (ctx) => {
        ctx.set('value', 42)
      }),
    )
    expect(context.require<number>('value')).toBe(42)
  })

  it('emits events to subscribers', async () => {
    const events = createEventDispatcher()
    let received = 0
    events.on('test', () => {
      received++
    })
    await events.emit('test', { value: 1 })
    expect(received).toBe(1)
  })
})
