import { describe, it, expect } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { afterReserve, bookedRecord, couplesPeople, firstName, parseBooked } from './afterReserve'

const session: BagSession = {
  locationId: 1,
  locationName: 'Costa del Este',
  services: [{ sessionTypeId: 49, name: 'Masaje Relax 60', priceCents: 9000, durationMinutes: 60 }],
  staffId: 100000064,
  staffRequested: true,
  staffName: 'Yessenia',
  startDateTime: '2026-12-10T17:00:00',
}

describe('afterReserve', () => {
  it('no gift cards: the appointment leaves the bag and the confirmation shows', () =>
    expect(afterReserve({ giftCards: [] })).toEqual({ clearAppointment: true, next: 'confirmation' }))

  it('with gift cards: the appointment still leaves the bag, then the cards are paid', () =>
    expect(afterReserve({ giftCards: [{ key: 'a' }] })).toEqual({ clearAppointment: true, next: 'pay-gift-cards' }))

  it('several gift cards: same answer, so a retry pays only the cards', () =>
    expect(afterReserve({ giftCards: [{}, {}] })).toEqual({ clearAppointment: true, next: 'pay-gift-cards' }))
})

describe('mimosa-booked record', () => {
  it('keeps the confirmation number, the appointment and when it was booked', () =>
    expect(bookedRecord('MIM-ABC', session, new Date('2026-12-09T15:00:00Z'))).toEqual({
      confirmationNumber: 'MIM-ABC',
      session,
      at: '2026-12-09T15:00:00.000Z',
    }))

  it('reads back what was written', () => {
    const record = bookedRecord('MIM-ABC', session, new Date('2026-12-09T15:00:00Z'))
    expect(parseBooked(JSON.stringify(record))).toEqual(record)
  })

  it('reads a record whose number is empty (booked, number not given)', () => {
    const record = bookedRecord('', session, new Date('2026-12-09T15:00:00Z'))
    expect(parseBooked(JSON.stringify(record))).toEqual(record)
  })

  it('nothing for a missing key, bad JSON or a record without an appointment', () => {
    expect(parseBooked(null)).toBeNull()
    expect(parseBooked('')).toBeNull()
    expect(parseBooked('{nope')).toBeNull()
    expect(parseBooked(JSON.stringify({ confirmationNumber: 'MIM-1', at: 'x' }))).toBeNull()
    expect(parseBooked(JSON.stringify({ confirmationNumber: 'MIM-1', at: 'x', session: { services: [] } }))).toBeNull()
    expect(parseBooked(JSON.stringify({ confirmationNumber: 7, at: 'x', session }))).toBeNull()
    expect(parseBooked(JSON.stringify({ confirmationNumber: 'MIM-1', session }))).toBeNull()
  })
})

describe('the companion name in the booked record', () => {
  const now = new Date('2026-12-09T15:00:00Z')
  it('is kept when given and a string', () => {
    const r = bookedRecord('MIM-ABC', session, now, 'María')
    expect(r.companionName).toBe('María')
    expect(parseBooked(JSON.stringify(r))?.companionName).toBe('María')
  })
  it('is left out when not given', () => expect('companionName' in bookedRecord('MIM-ABC', session, now)).toBe(false))
  it('is dropped when it is not a string', () => {
    const r = { ...bookedRecord('MIM-ABC', session, now), companionName: 42 }
    expect(parseBooked(JSON.stringify(r))?.companionName).toBeUndefined()
  })
})

describe('a couples record: the booker’s first name and the people lines', () => {
  const now = new Date('2026-12-09T15:00:00Z')
  const relax = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
  const stones = { sessionTypeId: 102, name: 'Piedras Calientes - 60 min', priceCents: 8900, durationMinutes: 60 }
  const couples: BagSession = { ...session, services: [relax], staffId: undefined, staffRequested: false, staffName: undefined, couples: { companionService: stones } }

  it('keeps the booker’s first name beside the companion’s, and reads it back', () => {
    const r = bookedRecord('MIM-ABC', couples, now, 'María', 'Juan')
    expect(r).toMatchObject({ companionName: 'María', bookerName: 'Juan' })
    expect(parseBooked(JSON.stringify(r))).toEqual(r)
  })
  it('a single record never keeps a booker name (it stays as it is today)', () => {
    expect(bookedRecord('MIM-ABC', session, now, undefined, 'Juan')).toEqual(bookedRecord('MIM-ABC', session, now))
    expect('bookerName' in bookedRecord('MIM-ABC', couples, now, 'María')).toBe(false)
  })
  it('drops a booker name that is not a string', () => {
    const r = { ...bookedRecord('MIM-ABC', couples, now, 'María'), bookerName: 7 }
    expect(parseBooked(JSON.stringify(r))?.bookerName).toBeUndefined()
  })

  it('"{booker} y {companion}" and one line per person with their treatment', () => {
    expect(couplesPeople(bookedRecord('MIM-ABC', couples, now, 'María', 'Juan'), false)).toEqual({
      names: 'Juan y María',
      lines: [
        { who: 'Juan', treatment: 'Mimosa Relax - 60 min' },
        { who: 'María', treatment: 'Piedras Calientes - 60 min' },
      ],
    })
    expect(couplesPeople(bookedRecord('MIM-ABC', couples, now, 'María', 'Juan'), true)?.names).toBe('Juan and María')
  })
  it('"Tú" / "You" when the booker’s name is not known', () => {
    expect(couplesPeople(bookedRecord('MIM-ABC', couples, now, 'María'), false)).toMatchObject({
      names: 'Tú y María',
      lines: [{ who: 'Tú' }, { who: 'María' }],
    })
    expect(couplesPeople(bookedRecord('MIM-ABC', couples, now, 'María'), true)?.names).toBe('You and María')
  })
  it('no companion name kept: no names line, the treatments without names', () =>
    expect(couplesPeople(bookedRecord('MIM-ABC', couples, now), false)).toEqual({
      names: null,
      lines: [
        { who: null, treatment: 'Mimosa Relax - 60 min' },
        { who: null, treatment: 'Piedras Calientes - 60 min' },
      ],
    }))
  it('add-ons: each person’s line reads "Treatment + Add-on"; names stay as they were', () => {
    const extra = { sessionTypeId: 201, name: 'Extra Piedras', priceCents: 1500, durationMinutes: 15, isAddon: true }
    const withAddons: BagSession = {
      ...couples,
      services: [relax, extra],
      couples: { companionService: stones, companionAddon: { ...extra, sessionTypeId: 202, name: 'Extra Aromas' } },
    }
    expect(couplesPeople(bookedRecord('MIM-ABC', withAddons, now, 'María', 'Juan'), false)).toEqual({
      names: 'Juan y María',
      lines: [
        { who: 'Juan', treatment: 'Mimosa Relax - 60 min + Extra Piedras' },
        { who: 'María', treatment: 'Piedras Calientes - 60 min + Extra Aromas' },
      ],
    })
    expect(couplesPeople(bookedRecord('MIM-ABC', withAddons, now), false)?.lines).toEqual([
      { who: null, treatment: 'Mimosa Relax - 60 min + Extra Piedras' },
      { who: null, treatment: 'Piedras Calientes - 60 min + Extra Aromas' },
    ])
  })
  it('nothing for a single record', () => expect(couplesPeople(bookedRecord('MIM-ABC', session, now), false)).toBeNull())

  it('a stored couples part without a readable treatment is dropped (the page never breaks on it)', () => {
    const r = { ...bookedRecord('MIM-ABC', couples, now, 'María'), session: { ...couples, couples: {} } }
    const back = parseBooked(JSON.stringify(r))
    expect(back).not.toBeNull()
    expect(back?.session).not.toHaveProperty('couples')
    expect(parseBooked(JSON.stringify({ ...r, session: { ...couples, couples: { companionService: { name: 5 } } } }))?.session).not.toHaveProperty('couples')
  })
})

describe('firstName', () => {
  it('the first word, trimmed', () => {
    expect(firstName('  Juan  Pérez ')).toBe('Juan')
    expect(firstName('Ana')).toBe('Ana')
  })
  it('nothing for an empty or missing name', () => {
    expect(firstName('   ')).toBeUndefined()
    expect(firstName(null)).toBeUndefined()
    expect(firstName(undefined)).toBeUndefined()
  })
})
