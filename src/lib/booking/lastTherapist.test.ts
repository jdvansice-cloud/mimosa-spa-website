import { describe, expect, it } from 'vitest'
import { lastTherapistFor, lastVisitFor } from './lastTherapist'

function stub(rows: unknown[]) {
  const calls: unknown[][] = []
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'lt', 'not', 'order', 'limit']) {
    b[m] = (...a: unknown[]) => {
      calls.push([m, ...a])
      return b
    }
  }
  b.then = (res: (v: unknown) => unknown) => res({ data: rows, error: null })
  return {
    supabase: {
      from: (t: string) => {
        calls.push(['from', t])
        return b
      },
    } as never,
    calls,
  }
}

describe('lastTherapistFor', () => {
  const now = new Date('2026-12-09T20:00:00Z') // 15:00 in Panama

  it('returns the first row mapped, filtering by client, spa, time and status', async () => {
    const { supabase, calls } = stub([{ staff_id: 7, staff_name: 'Ana' }])
    const out = await lastTherapistFor(supabase, 111, 1, now)
    expect(out).toEqual({ staffId: 7, staffName: 'Ana' })
    expect(calls).toContainEqual(['from', 'mb_appointments'])
    expect(calls).toContainEqual(['eq', 'client_id', '111'])
    expect(calls).toContainEqual(['eq', 'location_id', 1])
    expect(calls).toContainEqual(['lt', 'start_datetime', '2026-12-09T15:00:00'])
    expect(calls).toContainEqual(['not', 'status', 'in', '(Cancelled,LateCancelled,NoShow)'])
    expect(calls).toContainEqual(['not', 'staff_id', 'is', null])
    expect(calls).toContainEqual(['order', 'start_datetime', { ascending: false }])
  })

  it('returns null when there is no row', async () => {
    const { supabase } = stub([])
    expect(await lastTherapistFor(supabase, 111, 1, now)).toBeNull()
  })

  it('returns null when the latest row has no therapist name', async () => {
    const { supabase } = stub([{ staff_id: 7, staff_name: null }])
    expect(await lastTherapistFor(supabase, 111, 1, now)).toBeNull()
  })
})

describe('lastVisitFor', () => {
  const now = new Date('2026-12-09T20:00:00Z')

  it('returns the latest past visit with its treatment, keeping rows with no therapist', async () => {
    const { supabase, calls } = stub([{ session_type_id: 55, staff_id: 7, staff_name: 'Ana' }])
    expect(await lastVisitFor(supabase, 111, 1, now)).toEqual({ sessionTypeId: 55, staffId: 7, staffName: 'Ana' })
    expect(calls).toContainEqual(['select', 'session_type_id, staff_id, staff_name'])
    expect(calls).toContainEqual(['eq', 'client_id', '111'])
    expect(calls).toContainEqual(['eq', 'location_id', 1])
    expect(calls).toContainEqual(['lt', 'start_datetime', '2026-12-09T15:00:00'])
    expect(calls).toContainEqual(['not', 'status', 'in', '(Cancelled,LateCancelled,NoShow)'])
    expect(calls).not.toContainEqual(['not', 'staff_id', 'is', null])
    expect(calls).toContainEqual(['order', 'start_datetime', { ascending: false }])
  })

  it('answers null therapist fields when the visit had no therapist', async () => {
    const { supabase } = stub([{ session_type_id: '55', staff_id: null, staff_name: null }])
    expect(await lastVisitFor(supabase, 111, 1, now)).toEqual({ sessionTypeId: 55, staffId: null, staffName: null })
  })

  it('returns null when there is no visit, or the visit has no treatment', async () => {
    expect(await lastVisitFor(stub([]).supabase, 111, 1, now)).toBeNull()
    const { supabase } = stub([{ session_type_id: null, staff_id: 7, staff_name: 'Ana' }])
    expect(await lastVisitFor(supabase, 111, 1, now)).toBeNull()
  })
})
