import { describe, expect, it } from 'vitest'
import { bagWording, choicesFor } from './bagWording'

const weekday = { startDateTime: '2026-12-15T10:00:00' } // a Tuesday
const saturday = { startDateTime: '2026-12-12T10:00:00' }
const open = { enabled: true, servicesEnabled: true, allowPayAtSpa: true, peakPrepayRequired: true, peakDays: [5, 6, 0] }

describe('choicesFor (the appointment’s payment choices, as checkout shows them)', () => {
  it('counts settings not read yet as online payment off: the spa only', () => {
    expect(choicesFor(weekday, null)).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'online_off' })
  })

  it('services not paid online: the spa only, as today', () => {
    expect(choicesFor(weekday, { ...open, servicesEnabled: false }).reason).toBe('online_off')
    expect(choicesFor(weekday, { ...open, enabled: false }).reason).toBe('online_off')
  })

  it('follows the settings: a weekday offers both, a peak day online only, a promotion the spa only', () => {
    expect(choicesFor(weekday, open)).toMatchObject({ online: true, spa: true })
    expect(choicesFor(saturday, open)).toMatchObject({ online: true, spa: false, reason: 'peak' })
    expect(choicesFor({ ...weekday, promotionId: 'p1' }, open)).toMatchObject({ online: false, spa: true, reason: 'promotion' })
  })

  it('fills in what checkout fills in: pay at the spa allowed, Friday to Sunday as peak days', () => {
    const bare = { enabled: true, servicesEnabled: true, peakPrepayRequired: true }
    expect(choicesFor(weekday, bare)).toMatchObject({ online: true, spa: true })
    expect(choicesFor(saturday, bare)).toMatchObject({ online: true, spa: false })
  })
})

describe('choicesFor a couples appointment (R3: the bag and checkout agree)', () => {
  const couples = { couples: { companionService: { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900 } } }
  it('a day where singles could pay online: the spa only, reason couples', () => {
    expect(choicesFor(weekday, open)).toMatchObject({ online: true, spa: true })
    const c = choicesFor({ ...weekday, ...couples }, open)
    expect(c.spa).toBe(true)
    expect(c.online).toBe(false)
    expect(c.reason).toBe('couples')
    expect(bagWording({ choices: c, giftCards: 0 }, false)).toMatchObject({ button: 'Reservar', note: 'Pagas en el spa. No se cobra nada ahora.' })
  })
  it('a peak day too', () => expect(choicesFor({ ...saturday, ...couples }, open)).toMatchObject({ online: false, spa: true, reason: 'couples' }))
  it('no couples field: a single appointment, as today', () =>
    expect(choicesFor({ ...weekday, couples: undefined }, open)).toEqual(choicesFor(weekday, open)))
})

describe('bagWording (the bag’s and checkout’s words)', () => {
  const spaOnly = choicesFor(weekday, null)
  const both = choicesFor(weekday, open)
  const onlineOnly = choicesFor(saturday, open)

  it('an appointment paid at the spa is booked, not paid: nothing is charged now', () => {
    expect(bagWording({ choices: spaOnly, giftCards: 0 }, false)).toEqual({
      title: 'Reservar',
      button: 'Reservar',
      note: 'Pagas en el spa. No se cobra nada ahora.',
      totalLabel: 'Total en el spa',
    })
    expect(bagWording({ choices: spaOnly, giftCards: 0 }, true)).toEqual({
      title: 'Book',
      button: 'Book',
      note: 'You pay at the spa. Nothing is charged now.',
      totalLabel: 'Total at the spa',
    })
  })

  it('beside gift cards: only the cards are charged now', () => {
    expect(bagWording({ choices: spaOnly, giftCards: 1 }, false)).toEqual({
      title: 'Reservar y pagar',
      button: 'Continuar',
      note: 'La cita la pagas en el spa; ahora solo se cobran las gift cards.',
      totalLabel: 'Total',
    })
    expect(bagWording({ choices: spaOnly, giftCards: 2 }, true)).toEqual({
      title: 'Book and pay',
      button: 'Continue',
      note: 'You pay for the appointment at the spa; only the gift cards are charged now.',
      totalLabel: 'Total',
    })
  })

  it('both ways allowed: booked, and the way to pay is chosen next', () => {
    expect(bagWording({ choices: both, giftCards: 0 }, false)).toEqual({
      title: 'Reservar',
      button: 'Reservar',
      note: 'En el siguiente paso eliges: pagar en línea o en el spa.',
      totalLabel: 'Total',
    })
    expect(bagWording({ choices: both, giftCards: 1 }, true)).toEqual({
      title: 'Book and pay',
      button: 'Continue',
      note: 'Gift cards are paid online now; the appointment, online or at the spa.',
      totalLabel: 'Total',
    })
  })

  it('online only (a peak day), gift cards alone or an empty bag: paid, as today', () => {
    const paid = { title: 'Pagar', button: 'Pagar', note: null, totalLabel: 'Total' }
    expect(bagWording({ choices: onlineOnly, giftCards: 0 }, false)).toEqual(paid)
    expect(bagWording({ choices: onlineOnly, giftCards: 1 }, false)).toEqual(paid)
    expect(bagWording({ choices: null, giftCards: 2 }, false)).toEqual(paid)
    expect(bagWording({ choices: null, giftCards: 0 }, false)).toEqual(paid)
    expect(bagWording({ choices: null, giftCards: 1 }, true)).toEqual({ title: 'Checkout', button: 'Checkout', note: null, totalLabel: 'Total' })
  })
})
