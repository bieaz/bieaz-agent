export type EventHandler<T> = (event: T) => void | Promise<void>

export interface EventDispatcher {
  on<T>(type: string, handler: EventHandler<T>): () => void
  once<T>(type: string, handler: EventHandler<T>): () => void
  emit<T>(type: string, event: T): Promise<void>
  listenerCount(type?: string): number
}

export function createEventDispatcher(): EventDispatcher {
  const handlers = new Map<string, Set<EventHandler<unknown>>>()

  const dispatcher: EventDispatcher = {
    on<T>(type: string, handler: EventHandler<T>) {
      const set = handlers.get(type) ?? new Set()
      set.add(handler as EventHandler<unknown>)
      handlers.set(type, set)
      return () => {
        set.delete(handler as EventHandler<unknown>)
        if (set.size === 0) {
          handlers.delete(type)
        }
      }
    },
    once<T>(type: string, handler: EventHandler<T>) {
      const wrapped: EventHandler<T> = async (event) => {
        unsubscribe()
        await handler(event)
      }
      const unsubscribe = dispatcher.on(type, wrapped)
      return unsubscribe
    },
    async emit(type, event) {
      for (const handler of [...(handlers.get(type) ?? [])]) {
        await handler(event)
      }
    },
    listenerCount(type) {
      if (type) {
        return handlers.get(type)?.size ?? 0
      }
      return [...handlers.values()].reduce((total, set) => total + set.size, 0)
    },
  }

  return dispatcher
}
