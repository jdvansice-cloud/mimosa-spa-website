export type Resource<T> = { status: 'ok'; value: T } | { status: 'error' }

/**
 * A small page-lifetime cache for the panel's reads (services, spas, last
 * therapist), shaped for `useSyncExternalStore`: `snapshot()` is a new map on
 * every change and the same map in between. A key with no entry is loading or
 * not asked yet; a failed key is asked again on its next `load`.
 */
export function createResourceCache() {
  let snapshot: ReadonlyMap<string, Resource<unknown>> = new Map()
  const inflight = new Map<string, Promise<unknown>>()
  const listeners = new Set<() => void>()

  const commit = (next: Map<string, Resource<unknown>>) => {
    snapshot = next
    listeners.forEach((l) => l())
  }

  return {
    snapshot: () => snapshot,

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    load<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
      const done = snapshot.get(key)
      if (done?.status === 'ok') return Promise.resolve(done.value as T)
      const running = inflight.get(key)
      if (running) return running as Promise<T>
      const settle = (r: Resource<unknown>) => {
        if (inflight.get(key) !== p) return // forgotten meanwhile: don't keep a stale answer
        inflight.delete(key)
        commit(new Map(snapshot).set(key, r))
      }
      const p: Promise<T> = fetcher().then(
        (value) => {
          settle({ status: 'ok', value })
          return value
        },
        (error: unknown) => {
          settle({ status: 'error' })
          throw error
        },
      )
      inflight.set(key, p)
      return p
    },

    /** Keep a value known without a read (e.g. who just signed in); a read in flight for the key is dropped. */
    set<T>(key: string, value: T): void {
      inflight.delete(key)
      commit(new Map(snapshot).set(key, { status: 'ok', value }))
    },

    /** Drop every key starting with `prefix` (e.g. after signing in). */
    forget(prefix: string): void {
      let changed = false
      for (const key of [...inflight.keys()]) {
        if (key.startsWith(prefix)) {
          inflight.delete(key)
          changed = true // its answer will be dropped: tell readers so they ask again
        }
      }
      const next = new Map(snapshot)
      for (const key of snapshot.keys()) {
        if (key.startsWith(prefix)) {
          next.delete(key)
          changed = true
        }
      }
      if (changed) commit(next)
    },
  }
}

export type ResourceCache = ReturnType<typeof createResourceCache>
