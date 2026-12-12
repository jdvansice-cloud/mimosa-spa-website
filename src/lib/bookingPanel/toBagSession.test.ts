import { describe, it, expect, vi, afterEach } from 'vitest'
import { toBagSession, fromBagSession, appointmentIsPast, appointmentClock } from './toBagSession'
import { bagDisplayTotals, type BagSession } from '@/lib/bag/store'
import type { PanelChoice } from './types'

const choice: PanelChoice = {
  location: { id: 1, name: 'Costa del Este' },
  treatments: [
    { id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false },
  ],
  addons: [{ id: 80, name: 'Parafina', durationMinutes: 15, priceCents: 1500, isAddon: true }],
  staff: { id: 7, name: 'Ana', imageUrl: null },
  date: '2026-12-10',
  time: '15:00',
}

describe('toBagSession', () => {
  it('records a requested therapist', () => {
    const s = toBagSession(choice, [3, 7])
    expect(s).toMatchObject({
      locationId: 1,
      locationName: 'Costa del Este',
      staffId: 7,
      staffRequested: true,
      staffName: 'Ana',
      startDateTime: '2026-12-10T15:00:00',
    })
  })
  it('takes the first slot therapist for the best time', () => {
    const s = toBagSession({ ...choice, staff: null }, [3, 9])
    expect(s.staffId).toBe(3)
    expect(s.staffRequested).toBe(false)
    expect(s.staffName).toBeUndefined()
  })
  it('lists treatments then add-ons, keeping prices', () => {
    const s = toBagSession(choice, [7])
    expect(s.services).toEqual([
      { sessionTypeId: 49, name: 'Mimosa Relax - 60 min', priceCents: 8000, durationMinutes: 60, isAddon: false },
      { sessionTypeId: 80, name: 'Parafina', priceCents: 1500, durationMinutes: 15, isAddon: true },
    ])
  })
  it('carries the promotion', () => {
    const s = toBagSession({ ...choice, promotion: { id: 'p1', name: 'Dos x uno', serviceIds: [49, 50] } }, [7])
    expect(s).toMatchObject({ promotionId: 'p1', promotionName: 'Dos x uno', promoServiceIds: [49, 50] })
  })
  it('carries the promotion price, and none when the promotion has none', () => {
    const priced = toBagSession({ ...choice, promotion: { id: 'p1', name: 'Dos x uno', serviceIds: [49, 50], priceCents: 12900 } }, [7])
    expect(priced.promotionPriceCents).toBe(12900)
    const unpriced = toBagSession({ ...choice, promotion: { id: 'p1', name: 'Dos x uno', serviceIds: [49, 50] } }, [7])
    expect('promotionPriceCents' in unpriced).toBe(false)
  })
  it('has no promotion fields without a promotion', () => {
    expect('promotionId' in toBagSession(choice, [7])).toBe(false)
  })
})

describe('fromBagSession', () => {
  it('round-trips a choice with a requested therapist and promotion', () => {
    const c = { ...choice, promotion: { id: 'p1', name: 'Dos x uno', serviceIds: [49, 50] } }
    const { choice: back, date, time } = fromBagSession(toBagSession(c, [7]))
    expect({ ...back, date, time }).toEqual(c)
  })
  it('round-trips the promotion price (bag "Cambiar" keeps it)', () => {
    const c = { ...choice, promotion: { id: 'p1', name: 'Dos x uno', serviceIds: [49, 50], priceCents: 12900 } }
    const { choice: back } = fromBagSession(toBagSession(c, [7]))
    expect(back.promotion).toEqual({ id: 'p1', name: 'Dos x uno', serviceIds: [49, 50], priceCents: 12900 })
  })
  it('round-trips the promotion\'s days (bag "Cambiar" keeps a Monday-to-Thursday offer to those days)', () => {
    const c = { ...choice, promotion: { id: 'p1', name: 'Oferta', serviceIds: [49], weekdays: [1, 2, 3, 4] } }
    const s = toBagSession(c, [7])
    expect(s.promotionWeekdays).toEqual([1, 2, 3, 4])
    expect(fromBagSession(s).choice.promotion).toEqual({ id: 'p1', name: 'Oferta', serviceIds: [49], weekdays: [1, 2, 3, 4] })
  })
  it('keeps no days for a promotion offered any day, and reads a bag without them as any day', () => {
    const any = toBagSession({ ...choice, promotion: { id: 'p1', name: 'Dos x uno', serviceIds: [49, 50], weekdays: null } }, [7])
    expect('promotionWeekdays' in any).toBe(false)
    expect(fromBagSession(any).choice.promotion?.weekdays).toBeUndefined()
    const odd = { ...any, promotionWeekdays: ['x', 9] as unknown as number[] }
    expect(fromBagSession(odd).choice.promotion?.weekdays).toBeUndefined()
  })
  it('gives staff null for a best-time session', () => {
    const { choice: back } = fromBagSession(toBagSession({ ...choice, staff: null }, [3]))
    expect(back.staff).toBeNull()
  })
  it('converts a session saved before this build', () => {
    const old: BagSession = {
      locationId: 2,
      locationName: 'San Francisco',
      services: [{ sessionTypeId: 5, name: 'Facial', priceCents: 5000 }],
      startDateTime: '2026-12-11T09:30:00',
    }
    const r = fromBagSession(old)
    expect(r.choice.treatments).toEqual([
      { id: 5, name: 'Facial', durationMinutes: 0, priceCents: 5000, isAddon: false },
    ])
    expect(r.choice.addons).toEqual([])
    expect(r.choice.promotion).toBeUndefined()
    expect(r.choice.staff).toBeNull()
    expect(r.date).toBe('2026-12-11')
    expect(r.time).toBe('09:30')
  })
})

describe('appointmentIsPast', () => {
  const s = { startDateTime: '2026-12-10T15:00:00' }
  it('reads the start as Panama time', () => {
    expect(appointmentIsPast(s, new Date('2026-12-10T19:59:00Z'))).toBe(false)
    expect(appointmentIsPast(s, new Date('2026-12-10T20:00:00Z'))).toBe(true)
  })
  it('works on a session saved before this build', () => {
    const old: BagSession = {
      locationId: 1,
      locationName: 'X',
      services: [{ sessionTypeId: 1, name: 'A', priceCents: 1000 }],
      startDateTime: '2026-12-10T15:00:00',
    }
    expect(appointmentIsPast(old, new Date('2026-12-10T19:59:00Z'))).toBe(false)
    expect(bagDisplayTotals({ session: old, giftCards: [] }).servicesNetCents).toBe(1000)
  })
})

// Checkout without the panel (the live gift card checkout) must not be drawn
// again every minute for a clock only the panel's checkout reads.
describe('appointmentClock', () => {
  afterEach(() => vi.useRealTimers())

  it('off: starts nothing, and there is nothing to stop', () => {
    vi.useFakeTimers()
    const tick = vi.fn()

    expect(appointmentClock(false, tick)).toBeUndefined()

    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5 * 60_000)
    expect(tick).not.toHaveBeenCalled()
  })

  it('on: ticks once a minute until stopped', () => {
    vi.useFakeTimers()
    const tick = vi.fn()

    const stop = appointmentClock(true, tick)
    vi.advanceTimersByTime(59_999)
    expect(tick).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2 * 60_000)
    expect(tick).toHaveBeenCalledTimes(3)

    stop?.()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5 * 60_000)
    expect(tick).toHaveBeenCalledTimes(3)
  })
})

describe('a couples appointment', () => {
  const companion = { id: 102, name: 'Piedras Calientes - 60 min', durationMinutes: 60, priceCents: 8900, isAddon: false }
  const withCouples: PanelChoice = { ...choice, addons: [], couples: { companion } }
  it('keeps the companion treatment apart, with no therapist', () => {
    const s = toBagSession(withCouples, [7, 8])
    expect(s.services.map((x) => x.sessionTypeId)).toEqual([49])
    expect(s.couples).toEqual({
      companionService: { sessionTypeId: 102, name: 'Piedras Calientes - 60 min', priceCents: 8900, durationMinutes: 60, isAddon: false },
    })
    expect(s.staffId).toBeUndefined()
    expect(s.staffRequested).toBe(false)
  })
  it('round trips', () => {
    const back = fromBagSession(toBagSession(withCouples, [7, 8])).choice
    expect(back.treatments).toEqual(withCouples.treatments)
    expect(back.couples?.companion).toEqual(companion)
    expect(back.staff).toBeNull()
  })
  it('a bag saved before couples reads as a single appointment', () =>
    expect(fromBagSession(toBagSession(choice, [7])).choice.couples).toBeUndefined())
  describe('with add-ons for two', () => {
    const p15 = { id: 80, name: 'Extra Piedras Calientes (15 min)', durationMinutes: 15, priceCents: 1500, isAddon: true }
    const c15 = { id: 81, name: 'Extra Craneo Facial (15 min)', durationMinutes: 15, priceCents: 1500, isAddon: true }
    const withAddons: PanelChoice = { ...choice, addons: [p15], couples: { companion, companionAddon: c15 } }
    it('keeps both add-ons in the bag', () => {
      const s = toBagSession(withAddons, [7, 8])
      expect(s.services.map((x) => x.sessionTypeId)).toEqual([49, 80])
      expect(s.services[1].isAddon).toBe(true)
      expect(s.couples).toEqual({
        companionService: { sessionTypeId: 102, name: 'Piedras Calientes - 60 min', priceCents: 8900, durationMinutes: 60, isAddon: false },
        companionAddon: { sessionTypeId: 81, name: 'Extra Craneo Facial (15 min)', priceCents: 1500, durationMinutes: 15, isAddon: true },
      })
    })
    it('round trips', () => {
      const back = fromBagSession(toBagSession(withAddons, [7, 8])).choice
      expect(back.treatments).toEqual(withAddons.treatments)
      expect(back.addons).toEqual([p15])
      expect(back.couples).toEqual({ companion, companionAddon: c15 })
    })
    it('a bag saved before add-ons has no companionAddon key', () => {
      const s = toBagSession(withCouples, [7, 8])
      expect('companionAddon' in (s.couples ?? {})).toBe(false)
      expect('companionAddon' in (fromBagSession(s).choice.couples ?? {})).toBe(false)
    })
  })
})
