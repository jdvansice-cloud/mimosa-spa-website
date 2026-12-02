import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { reloadEvery } from './reloadEvery'

// A page that asks the server for itself again while something is on its way
// (the thank-you page while gift cards are issued). It must give up by itself:
// a tab left open is not a reason to ask for ever.

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const seconds = (n: number) => n * 1000

describe('reloadEvery', () => {
  it('reloads once per interval', () => {
    const reload = vi.fn()
    reloadEvery(reload, seconds(3), seconds(120))

    vi.advanceTimersByTime(seconds(2))
    expect(reload).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(seconds(8))
    expect(reload).toHaveBeenCalledTimes(3)
  })

  it('stops by itself once the time it was given is over', () => {
    const reload = vi.fn()
    reloadEvery(reload, seconds(3), seconds(120))

    vi.advanceTimersByTime(seconds(119))
    expect(reload).toHaveBeenCalledTimes(39)
    vi.advanceTimersByTime(seconds(3600))
    expect(reload).toHaveBeenCalledTimes(39)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops sooner when told to', () => {
    const reload = vi.fn()
    const stop = reloadEvery(reload, seconds(3), seconds(120))

    vi.advanceTimersByTime(seconds(6))
    stop()
    vi.advanceTimersByTime(seconds(60))

    expect(reload).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})
