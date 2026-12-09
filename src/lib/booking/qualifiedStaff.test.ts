import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getQualifiedStaff, historyStaff, resetQualifiedStaffCache } from './qualifiedStaff'

const dbCalls: unknown[][] = []
let dbRows: unknown[] = []
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'gte', 'not', 'order', 'limit']) {
      b[m] = (...a: unknown[]) => {
        dbCalls.push([m, ...a])
        return b
      }
    }
    b.then = (res: (v: unknown) => unknown) => res({ data: dbRows, error: null })
    return {
      from: (t: string) => {
        dbCalls.push(['from', t])
        return b
      },
    }
  },
}))

const ana = { id: 1, name: 'Ana', imageUrl: null }
const bea = { id: 2, name: 'Bea', imageUrl: 'b.jpg' }
const cami = { id: 3, name: 'Cami', imageUrl: null }

beforeEach(() => {
  resetQualifiedStaffCache()
  dbCalls.length = 0
  dbRows = []
})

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

  it('keeps at most 200 entries, dropping the oldest', async () => {
    const fetchStaff = vi.fn(async () => [ana])
    for (let id = 1; id <= 201; id++) await getQualifiedStaff(1, [id], { fetchStaff })
    expect(fetchStaff).toHaveBeenCalledTimes(201)
    await getQualifiedStaff(1, [201], { fetchStaff })
    expect(fetchStaff).toHaveBeenCalledTimes(201) // newest still cached
    await getQualifiedStaff(1, [1], { fetchStaff })
    expect(fetchStaff).toHaveBeenCalledTimes(202) // oldest was dropped
  })

  it('caches an empty Mindbody answer', async () => {
    const fetchStaff = vi.fn(async () => [])
    await getQualifiedStaff(1, [999], { fetchStaff })
    await getQualifiedStaff(1, [999], { fetchStaff })
    expect(fetchStaff).toHaveBeenCalledTimes(1)
  })
})

describe('historyStaff (the real fallback query)', () => {
  it('filters, orders and limits, and dedupes by staff id, skipping rows with no name', async () => {
    dbRows = [
      { staff_id: 7, staff_name: 'Ana' },
      { staff_id: '7', staff_name: 'Ana' },
      { staff_id: 8, staff_name: null },
      { staff_id: 9, staff_name: 'Bea' },
    ]
    const out = await historyStaff(1, 49, new Date('2026-12-09T20:00:00Z'))
    expect(out).toEqual([
      { id: 7, name: 'Ana', imageUrl: null },
      { id: 9, name: 'Bea', imageUrl: null },
    ])
    expect(dbCalls).toContainEqual(['from', 'mb_appointments'])
    expect(dbCalls).toContainEqual(['eq', 'location_id', 1])
    expect(dbCalls).toContainEqual(['eq', 'session_type_id', 49])
    expect(dbCalls).toContainEqual(['not', 'status', 'in', '(Cancelled,LateCancelled,NoShow)'])
    expect(dbCalls).toContainEqual(['not', 'staff_id', 'is', null])
    expect(dbCalls).toContainEqual(['gte', 'start_datetime', '2026-12-09T15:00:00'])
    expect(dbCalls).toContainEqual(['order', 'start_datetime', { ascending: false }])
    expect(dbCalls).toContainEqual(['limit', 1000])
  })
})
