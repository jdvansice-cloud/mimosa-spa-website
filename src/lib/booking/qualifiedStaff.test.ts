import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getQualifiedStaff, resetQualifiedStaffCache } from './qualifiedStaff'

const ana = { id: 1, name: 'Ana', imageUrl: null }
const bea = { id: 2, name: 'Bea', imageUrl: 'b.jpg' }
const cami = { id: 3, name: 'Cami', imageUrl: null }

beforeEach(() => resetQualifiedStaffCache())

describe('getQualifiedStaff', () => {
  it('keeps only therapists who can do every treatment', async () => {
    const fetchStaff = vi.fn(async (_l: number, s: number) => (s === 49 ? [ana, bea] : [bea, cami]))
    const out = await getQualifiedStaff(1, [49, 174], { fetchStaff })
    expect(out).toEqual([bea])
  })

  it('does not ask Mindbody again within the hour, but does after 61 minutes', async () => {
    const fetchStaff = vi.fn(async () => [ana])
    let t = new Date('2026-12-09T10:00:00Z')
    const now = () => t
    await getQualifiedStaff(1, [49], { fetchStaff, now })
    t = new Date('2026-12-09T10:30:00Z')
    await getQualifiedStaff(1, [49], { fetchStaff, now })
    expect(fetchStaff).toHaveBeenCalledTimes(1)
    t = new Date('2026-12-09T11:01:00Z')
    await getQualifiedStaff(1, [49], { fetchStaff, now })
    expect(fetchStaff).toHaveBeenCalledTimes(2)
  })

  it('falls back to history when Mindbody throws, and does not cache that', async () => {
    const fetchStaff = vi.fn(async () => {
      throw new Error('down')
    })
    const history = vi.fn(async (_l: number, _s: number, _since: Date) => [cami])
    const now = () => new Date('2026-12-09T10:00:00Z')
    const out = await getQualifiedStaff(1, [49], { fetchStaff, history, now })
    expect(out).toEqual([cami])
    const since = history.mock.calls[0][2]
    expect(Math.round((now().getTime() - since.getTime()) / 86400000)).toBe(183)
    await getQualifiedStaff(1, [49], { fetchStaff, history, now })
    expect(fetchStaff).toHaveBeenCalledTimes(2)
  })

  it('throws when Mindbody and history both fail', async () => {
    const fetchStaff = vi.fn(async () => {
      throw new Error('down')
    })
    const history = vi.fn(async () => {
      throw new Error('db')
    })
    await expect(getQualifiedStaff(1, [49], { fetchStaff, history })).rejects.toThrow()
  })
})
