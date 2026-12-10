import { describe, expect, it, vi } from 'vitest'
import { createResourceCache } from './resourceCache'

const deferred = <T,>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createResourceCache', () => {
  it('asks once for concurrent loads and keeps the answer', async () => {
    const cache = createResourceCache()
    const d = deferred<number[]>()
    const fetcher = vi.fn(() => d.promise)
    const a = cache.load('k', fetcher)
    const b = cache.load('k', fetcher)
    expect(cache.snapshot().get('k')).toBeUndefined()
    d.resolve([1, 2])
    expect(await a).toEqual([1, 2])
    expect(await b).toEqual([1, 2])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(cache.snapshot().get('k')).toEqual({ status: 'ok', value: [1, 2] })
    expect(await cache.load('k', fetcher)).toEqual([1, 2])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('records a failure and asks again on the next load', async () => {
    const cache = createResourceCache()
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('ok')
    await expect(cache.load('k', fetcher)).rejects.toThrow('down')
    expect(cache.snapshot().get('k')).toEqual({ status: 'error' })
    expect(await cache.load('k', fetcher)).toBe('ok')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('gives a new snapshot on each change, the same one in between, and tells subscribers', async () => {
    const cache = createResourceCache()
    const listener = vi.fn()
    const off = cache.subscribe(listener)
    const before = cache.snapshot()
    expect(cache.snapshot()).toBe(before)
    await cache.load('k', async () => 1)
    expect(cache.snapshot()).not.toBe(before)
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    await cache.load('j', async () => 2)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('forget drops the keys with a prefix so the next load asks again', async () => {
    const cache = createResourceCache()
    await cache.load('last:1', async () => 'a')
    await cache.load('last:2', async () => 'b')
    await cache.load('services:1', async () => 'c')
    cache.forget('last:')
    expect([...cache.snapshot().keys()]).toEqual(['services:1'])
    const fetcher = vi.fn(async () => 'z')
    expect(await cache.load('last:1', fetcher)).toBe('z')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('an answer that lands after forget is not kept, and readers are told to ask again', async () => {
    const cache = createResourceCache()
    const d = deferred<string>()
    const pending = cache.load('last:1', () => d.promise)
    const listener = vi.fn()
    cache.subscribe(listener)
    const before = cache.snapshot()
    cache.forget('last:')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(cache.snapshot()).not.toBe(before)
    d.resolve('stale')
    expect(await pending).toBe('stale')
    expect(cache.snapshot().has('last:1')).toBe(false)
  })

  it('set keeps a value known without a read, over a read still in flight', async () => {
    const cache = createResourceCache()
    const d = deferred<string>()
    const pending = cache.load('me', () => d.promise)
    const listener = vi.fn()
    cache.subscribe(listener)
    cache.set('me', 'signed in')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(cache.snapshot().get('me')).toEqual({ status: 'ok', value: 'signed in' })
    d.resolve('stale')
    await pending
    expect(cache.snapshot().get('me')).toEqual({ status: 'ok', value: 'signed in' })
    const fetcher = vi.fn(async () => 'read')
    expect(await cache.load('me', fetcher)).toBe('signed in')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
