import { describe, it, expect } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { slotLostFor } from './slotLost'

const appointment = (): BagSession => ({
  locationId: 1,
  locationName: 'Costa del Este',
  services: [{ sessionTypeId: 49, name: 'Masaje Relax 60', priceCents: 9000, durationMinutes: 60 }],
  staffId: 100000064,
  staffRequested: true,
  staffName: 'Yessenia',
  startDateTime: '2026-12-10T17:00:00',
})

describe('slotLostFor', () => {
  it('lost on the appointment in the bag: still lost', () => {
    const a = appointment()
    expect(slotLostFor(a, a)).toBe(true)
  })

  it('the panel wrote the appointment again, identical in every field: no longer lost', () => {
    const lost = appointment()
    const again = appointment()
    expect(again).toEqual(lost)
    expect(slotLostFor(lost, again)).toBe(false)
  })

  it('another time: no longer lost', () =>
    expect(slotLostFor(appointment(), { ...appointment(), startDateTime: '2026-12-10T18:00:00' })).toBe(false))

  it('the appointment left the bag, or nothing was lost', () => {
    expect(slotLostFor(appointment(), null)).toBe(false)
    expect(slotLostFor(null, appointment())).toBe(false)
    expect(slotLostFor(null, null)).toBe(false)
  })
})
