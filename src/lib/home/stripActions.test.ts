import { describe, it, expect } from 'vitest'
import type { PanelPromotion } from '@/lib/bookingPanel/entryOptions'
import type { StripTreatment } from './strip'
import {
  openForAgain,
  openForCard,
  openForPromotionSeeTimes,
  openForPromotionTime,
  openForSeeTimes,
  openForTime,
  reservarHref,
  cardName,
  stripPrice,
  visibleCards,
} from './stripActions'

const RELAX: StripTreatment = {
  id: 101,
  name: 'Mimosa Relax',
  durationMinutes: 90,
  priceCents: 10900,
  photo: 'https://example.supabase.co/storage/v1/object/public/images/relax.jpg',
  rank: 1,
  description: '',
}
const PANEL_RELAX = { id: 101, name: 'Mimosa Relax', durationMinutes: 90, priceCents: 10900, isAddon: false }
const SF = { id: 2, name: 'San Francisco' }
const AT = { date: '2026-12-10', time: '15:00' }

const PROMO: PanelPromotion = {
  id: 'promo-1',
  name: 'Relax + Facial',
  serviceIds: [101, 202],
  priceCents: 9900,
  treatments: [
    PANEL_RELAX,
    { id: 202, name: 'Facial Express', durationMinutes: 30, priceCents: 4500, isAddon: false },
  ],
}

describe('openForCard', () => {
  it('opens the panel on the treatment, from the homepage, with no spa', () => {
    expect(openForCard(RELAX)).toStrictEqual({ treatment: PANEL_RELAX, entry: 'home' })
  })

  it('keeps a price in cents that is not whole dollars', () => {
    expect(openForCard({ ...RELAX, priceCents: 8453 }).treatment?.priceCents).toBe(8453)
  })

  it('leaves an unknown length at 0 for the panel to fill', () => {
    expect(openForCard({ ...RELAX, durationMinutes: 0 }).treatment?.durationMinutes).toBe(0)
  })
})

describe('openForTime', () => {
  it('resumes at step 4 with the treatment, the spa, that day and time, any therapist', () => {
    expect(openForTime(RELAX, SF, AT)).toStrictEqual({
      resume: {
        choice: { location: SF, treatments: [PANEL_RELAX], addons: [], staff: null },
        date: '2026-12-10',
        time: '15:00',
      },
      entry: 'home',
    })
  })
})

describe('openForSeeTimes', () => {
  it('resumes at step 4 with the treatment and the spa, no day chosen', () => {
    expect(openForSeeTimes(RELAX, SF)).toStrictEqual({
      resume: { choice: { location: SF, treatments: [PANEL_RELAX], addons: [], staff: null } },
      entry: 'home',
    })
  })
})

describe('openForPromotionTime', () => {
  it('resumes in promotion mode with all its treatments, that day and time', () => {
    expect(openForPromotionTime(PROMO, SF, AT)).toStrictEqual({
      resume: {
        choice: {
          location: SF,
          treatments: PROMO.treatments,
          addons: [],
          staff: null,
          promotion: { id: 'promo-1', name: 'Relax + Facial', serviceIds: [101, 202], priceCents: 9900 },
        },
        date: '2026-12-10',
        time: '15:00',
      },
      entry: 'home',
    })
  })

  it('leaves the price out when the promotion has none', () => {
    const { priceCents: _drop, ...noPrice } = PROMO
    const opened = openForPromotionTime(noPrice, SF, AT)
    expect(opened.resume?.choice.promotion).toStrictEqual({
      id: 'promo-1',
      name: 'Relax + Facial',
      serviceIds: [101, 202],
    })
  })
})

describe('openForPromotionSeeTimes', () => {
  it('resumes at step 4 in promotion mode with all its treatments and the spa, no day chosen', () => {
    expect(openForPromotionSeeTimes(PROMO, SF)).toStrictEqual({
      resume: {
        choice: {
          location: SF,
          treatments: PROMO.treatments,
          addons: [],
          staff: null,
          promotion: { id: 'promo-1', name: 'Relax + Facial', serviceIds: [101, 202], priceCents: 9900 },
        },
      },
      entry: 'home',
    })
  })
})

describe('openForAgain', () => {
  const treatment = { id: 101, name: 'Mimosa Relax', durationMinutes: 90, priceCents: 10900 }

  it('resumes on last visit’s treatment and therapist at that spa, no day chosen', () => {
    expect(openForAgain({ treatment, staff: { id: 77, name: 'Ana' } }, SF)).toStrictEqual({
      resume: {
        choice: {
          location: SF,
          treatments: [PANEL_RELAX],
          addons: [],
          staff: { id: 77, name: 'Ana', imageUrl: null },
        },
      },
      entry: 'home',
    })
  })

  it('opens with any therapist when last time’s is no longer offered', () => {
    expect(openForAgain({ treatment, staff: null }, SF)).toStrictEqual({
      resume: { choice: { location: SF, treatments: [PANEL_RELAX], addons: [], staff: null } },
      entry: 'home',
    })
  })
})

describe('reservarHref', () => {
  it('links a treatment to the booking page with its service id', () => {
    expect(reservarHref('es', { kind: 'treatment', id: 101 })).toBe('/es/reservar?serviceId=101')
  })

  it('links a promotion to the booking page with its promotion id', () => {
    expect(reservarHref('en', { kind: 'promotion', id: 'promo-1' })).toBe('/en/reservar?promotionId=promo-1')
  })
})

describe('visibleCards', () => {
  const cards = [{ id: 3 }, { id: 1 }, { id: 2 }]

  it('keeps every card while the spa’s list is not known', () => {
    expect(visibleCards(cards, null)).toStrictEqual(cards)
  })

  it('keeps only what the spa offers, in the cards’ order', () => {
    expect(visibleCards(cards, [1, 2, 9])).toStrictEqual([{ id: 1 }, { id: 2 }])
  })

  it('keeps every card when the spa’s list offers none of them (a bad answer, as the panel’s spa rule)', () => {
    expect(visibleCards(cards, [])).toStrictEqual(cards)
    expect(visibleCards(cards, [9])).toStrictEqual(cards)
  })

  it('keeps no card when there are none', () => {
    expect(visibleCards([], [1])).toStrictEqual([])
  })
})

describe('stripPrice', () => {
  it('writes whole dollars', () => {
    expect(stripPrice(10900)).toBe('$109')
  })

  it('rounds to whole dollars as the menu does', () => {
    expect(stripPrice(8453)).toBe('$85')
    expect(stripPrice(8450)).toBe('$85')
    expect(stripPrice(8449)).toBe('$84')
  })
})

describe('cardName', () => {
  it('drops a length the meta line already shows', () => {
    expect(cardName('Day Spa - 150 min', 150)).toBe('Day Spa')
    expect(cardName('Mimosa Relax - 90 min', 90)).toBe('Mimosa Relax')
    expect(cardName('Baño de Luna – 120 min', 120)).toBe('Baño de Luna')
    expect(cardName('Masaje Oriental de Pies (30 min)', 30)).toBe('Masaje Oriental de Pies')
    expect(cardName('Liberador 45min', 45)).toBe('Liberador')
  })

  it('keeps a name with no length, or with a length other than the one shown', () => {
    expect(cardName('Escape al Cielo', 120)).toBe('Escape al Cielo')
    expect(cardName('Mimosa Relax - 60 min', 90)).toBe('Mimosa Relax - 60 min')
  })

  it('keeps the name whole when no length is shown', () => {
    expect(cardName('Mimosa Relax - 90 min', null)).toBe('Mimosa Relax - 90 min')
    expect(cardName('Mimosa Relax - 90 min', 0)).toBe('Mimosa Relax - 90 min')
  })

  it('never leaves an empty name', () => {
    expect(cardName('90 min', 90)).toBe('90 min')
  })
})
