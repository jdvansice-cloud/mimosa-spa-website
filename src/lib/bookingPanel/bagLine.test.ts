import { describe, it, expect } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { bagLineView, bagResume, showBagAfterAdd } from './bagLine'

const session: BagSession = {
  locationId: 1,
  locationName: 'Costa del Este',
  services: [
    { sessionTypeId: 49, name: 'Mimosa Relax - 60 min', priceCents: 8000, durationMinutes: 60, isAddon: false },
    { sessionTypeId: 80, name: 'Parafina', priceCents: 1500, durationMinutes: 15, isAddon: true },
  ],
  staffId: 7,
  staffRequested: true,
  staffName: 'Ana',
  startDateTime: '2026-12-10T17:00:00',
}

// 2026-12-09 12:00 in Panama (UTC-5).
const before = new Date('2026-12-09T17:00:00Z')
// 2026-12-10 17:00 in Panama: the appointment's start.
const atStart = new Date('2026-12-10T22:00:00Z')

describe('bagLineView', () => {
  it('treatments, day and time in plain Spanish casing, minutes, spa, therapist', () =>
    expect(bagLineView(session, 'es', before)).toEqual({
      title: 'Mimosa Relax - 60 min + Parafina',
      when: 'Jueves 10 de diciembre · 5:00 pm',
      minutes: 75,
      spa: 'Costa del Este',
      therapist: 'Ana',
      past: false,
      couples: false,
    }))

  it('English', () => expect(bagLineView(session, 'en', before).when).toBe('Thursday, December 10 · 5:00 PM'))

  it('a promotion by its name, then the extra treatments and add-ons', () => {
    const promo: BagSession = {
      ...session,
      services: [
        { sessionTypeId: 101, name: 'Masaje Relajante - 60 min', priceCents: 6500, durationMinutes: 60, isAddon: false },
        { sessionTypeId: 102, name: 'Facial Express', priceCents: 3500, durationMinutes: 30, isAddon: false },
        { sessionTypeId: 70, name: 'Exfoliacion de pies', priceCents: 1700, durationMinutes: 20, isAddon: true },
      ],
      promotionId: 'p-mama',
      promotionName: 'Day Spa para Mamá',
      promoServiceIds: [101, 102],
      promotionPriceCents: 9900,
    }
    expect(bagLineView(promo, 'es', before).title).toBe('Day Spa para Mamá + Exfoliacion de pies')
    // A bag saved without the promotion's name lists every treatment, as before.
    expect(bagLineView({ ...promo, promotionName: undefined }, 'es', before).title).toBe(
      'Masaje Relajante - 60 min + Facial Express + Exfoliacion de pies',
    )
  })

  it('no therapist when none was asked for, even though one is recorded', () =>
    expect(bagLineView({ ...session, staffRequested: false, staffName: undefined }, 'es', before).therapist).toBeNull())

  it('no minutes when a length is unknown (a bag from before the panel)', () => {
    const old = { ...session, services: session.services.map(({ durationMinutes: _d, ...x }) => x) }
    expect(bagLineView(old, 'es', before).minutes).toBeNull()
  })

  it('past once the start has come (Panama time)', () => {
    expect(bagLineView(session, 'es', atStart).past).toBe(true)
    expect(bagLineView(session, 'es', new Date(atStart.getTime() - 60_000)).past).toBe(false)
  })
})

describe('bagResume', () => {
  it('the bag’s choice with its day and time picked', () =>
    expect(bagResume(session, before)).toEqual({
      choice: {
        location: { id: 1, name: 'Costa del Este' },
        treatments: [{ id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false }],
        addons: [{ id: 80, name: 'Parafina', durationMinutes: 15, priceCents: 1500, isAddon: true }],
        staff: { id: 7, name: 'Ana', imageUrl: null },
      },
      date: '2026-12-10',
      time: '17:00',
    }))

  it('a time that has passed is not picked again; the day stays', () => {
    const r = bagResume(session, atStart)
    expect(r.date).toBe('2026-12-10')
    expect(r).not.toHaveProperty('time')
  })

  it('carries the promotion back (R6)', () =>
    expect(
      bagResume({ ...session, promotionId: 'p-1', promotionName: 'Relax + Facial', promoServiceIds: [49] }, before).choice.promotion,
    ).toEqual({ id: 'p-1', name: 'Relax + Facial', serviceIds: [49] }))
})

describe('showBagAfterAdd', () => {
  it('opens the bag anywhere but checkout', () => {
    expect(showBagAfterAdd('/es/menu/corporales')).toBe(true)
    expect(showBagAfterAdd('/en/reservar')).toBe(true)
    expect(showBagAfterAdd('/es')).toBe(true)
    expect(showBagAfterAdd(null)).toBe(true)
    expect(showBagAfterAdd('/es/checkoutx')).toBe(true)
  })
  it('stays on checkout', () => {
    expect(showBagAfterAdd('/es/checkout')).toBe(false)
    expect(showBagAfterAdd('/en/checkout/')).toBe(false)
    expect(showBagAfterAdd('/es/checkout/gracias')).toBe(false)
  })
})

describe('a couples appointment in the bag line', () => {
  const relax = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
  const same: BagSession = {
    locationId: 1,
    locationName: 'Costa del Este',
    startDateTime: '2030-01-10T10:00:00',
    services: [relax],
    couples: { companionService: relax },
  }
  it('flags couples, joins both names, counts the length once', () => {
    const v = bagLineView(same, 'es', new Date('2030-01-01'))
    expect(v.couples).toBe(true)
    expect(v.minutes).toBe(60)
    expect(v.title).toBe('Mimosa Relax - 60 min + Mimosa Relax - 60 min')
  })
})
