export type EventHandler<T> = (event: T) => void | Promise<void>
export type EventMap = { readonly [type: string]: unknown }

export interface EventHandlerErrorContext<TType extends string, TEvent> {
  readonly type: TType
  readonly event: TEvent
}

export interface EventDispatcherOptions {
  readonly onHandlerError?: (
    error: unknown,
    context: EventHandlerErrorContext<string, unknown>,
  ) => void
}

export interface EventDispatcher<TEvents extends EventMap = EventMap> {
  on<K extends keyof TEvents & string>(type: K, handler: EventHandler<TEvents[K]>): () => void
  once<K extends keyof TEvents & string>(type: K, handler: EventHandler<TEvents[K]>): () => void
  emit<K extends keyof TEvents & string>(type: K, event: TEvents[K]): Promise<void>
  listenerCount(type?: keyof TEvents & string): number
}

export function createEventDispatcher<TEvents extends EventMap = EventMap>(
  options: EventDispatcherOptions = {},
): EventDispatcher<TEvents> {
  const onHandlerError =
    options.onHandlerError ??
    ((error, context) => {
      console.error(`[event dispatcher] handler failed for "${context.type}"`, error)
    })
  const handlers = new Map<string, Set<EventHandler<unknown>>>()

  const dispatcher: EventDispatcher<TEvents> = {
    on<K extends keyof TEvents & string>(type: K, handler: EventHandler<TEvents[K]>) {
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
    once<K extends keyof TEvents & string>(type: K, handler: EventHandler<TEvents[K]>) {
      const wrapped: EventHandler<TEvents[K]> = async (event) => {
        unsubscribe()
        await handler(event)
      }
      const unsubscribe = dispatcher.on(type, wrapped)
      return unsubscribe
    },
    async emit<K extends keyof TEvents & string>(type: K, event: TEvents[K]) {
      for (const handler of [...(handlers.get(type) ?? [])]) {
        try {
          await handler(event as never)
        } catch (error) {
          onHandlerError(error, { type, event })
        }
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
