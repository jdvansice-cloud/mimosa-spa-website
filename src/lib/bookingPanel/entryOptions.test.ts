import { describe, it, expect, vi } from 'vitest'
import { loadPromotionForPanel, panelTreatmentOf, promotionForPanel, treatmentById } from './entryOptions'

describe('panelTreatmentOf', () => {
  it('a menu treatment: dollars (ITBMS already out) to cents, never an add-on', () =>
    expect(panelTreatmentOf({ Id: 49, Name: 'Mimosa Relax - 60 min', Duration: 60, Price: 80 })).toEqual({
      id: 49,
      name: 'Mimosa Relax - 60 min',
      durationMinutes: 60,
      priceCents: 8000,
      isAddon: false,
    }))

  it('rounds fractional cents', () => expect(panelTreatmentOf({ Id: 1, Name: 'X', Duration: 60, Price: 79.439 }).priceCents).toBe(7944))

  it('a missing or zero length is 0 (filled from the spa list before asking for times)', () => {
    expect(panelTreatmentOf({ Id: 1, Name: 'X', Duration: 0, Price: 80 }).durationMinutes).toBe(0)
    expect(panelTreatmentOf({ Id: 1, Name: 'X', Duration: null, Price: 80 }).durationMinutes).toBe(0)
  })

  it('a missing price is 0', () => expect(panelTreatmentOf({ Id: 1, Name: 'X', Duration: 60, Price: null }).priceCents).toBe(0))
})

describe('treatmentById', () => {
  const rows = [
    { id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false, category: 'Masajes', description: '<p>x</p>' },
  ]
  it('finds the treatment and keeps only the panel fields', () =>
    expect(treatmentById(rows, 49)).toEqual({ id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false }))
  it('null when the list lacks it', () => expect(treatmentById(rows, 50)).toBeNull())
})

const promo = {
  id: 'p-1',
  title_es: 'Relax + Facial',
  title_en: 'Relax + Facial (EN)',
  price: 99,
  mindbody_service_ids: ['49', '61'],
  services: [
    { Id: 61, Name: 'Facial Express', Duration: 30, Price: 40, OnlineBooking: true, Category: '', ProgramId: 2 },
    { Id: 49, Name: 'Mimosa Relax - 60 min', Duration: 60, Price: 80, OnlineBooking: true, Category: '', ProgramId: 1 },
  ],
}

describe('promotionForPanel', () => {
  it('the promotion with its treatments, in the promotion’s order', () =>
    expect(promotionForPanel(promo, 'es')).toEqual({
      id: 'p-1',
      name: 'Relax + Facial',
      serviceIds: [49, 61],
      priceCents: 9900,
      treatments: [
        { id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false },
        { id: 61, name: 'Facial Express', durationMinutes: 30, priceCents: 4000, isAddon: false },
      ],
    }))

  it('the English title in English, the Spanish one when there is none', () => {
    expect(promotionForPanel(promo, 'en')?.name).toBe('Relax + Facial (EN)')
    expect(promotionForPanel({ ...promo, title_en: null }, 'en')?.name).toBe('Relax + Facial')
    expect(promotionForPanel({ ...promo, title_en: '  ' }, 'en')?.name).toBe('Relax + Facial')
  })

  it('carries the promotion price in cents (before ITBMS), its treatments together cost that', () => {
    expect(promotionForPanel({ ...promo, price: 129 }, 'es')?.priceCents).toBe(12900)
    expect(promotionForPanel({ ...promo, price: '79.99' }, 'es')?.priceCents).toBe(7999)
    expect(promotionForPanel({ ...promo, price: 0 }, 'es')?.priceCents).toBe(0)
  })

  it('leaves the price out when it cannot be read (the treatments then count at their own prices)', () => {
    for (const price of [undefined, null, 'x', -5]) {
      const p = promotionForPanel({ ...promo, price }, 'es')
      expect(p).not.toBeNull()
      expect(p && 'priceCents' in p).toBe(false)
    }
  })

  it('takes ids stored as numbers too', () => expect(promotionForPanel({ ...promo, mindbody_service_ids: [49, 61] }, 'es')?.serviceIds).toEqual([49, 61]))

  it('null when Mindbody gave no treatments (the route answers an empty list when it fails)', () =>
    expect(promotionForPanel({ ...promo, services: [] }, 'es')).toBeNull())

  it('null when no treatment ids are configured', () =>
    expect(promotionForPanel({ ...promo, mindbody_service_ids: [], services: [] }, 'es')).toBeNull())

  it('null when one of its ids is missing from the treatments (checkout would refuse the promotion)', () =>
    expect(promotionForPanel({ ...promo, services: [promo.services[1]] }, 'es')).toBeNull())

  it('null for the same treatment twice: WhatsApp only', () =>
    expect(promotionForPanel({ ...promo, mindbody_service_ids: ['49', '49'] }, 'es')).toBeNull())

  it('carries the days the promotion is offered on (a link-only offer, Monday to Thursday)', () =>
    expect(promotionForPanel({ ...promo, weekdays: [4, 1, 2, 3] }, 'es')?.weekdays).toEqual([1, 2, 3, 4]))

  it('no days, or an answer from before they were sent: any day (no weekdays)', () => {
    for (const weekdays of [undefined, null, []]) {
      const p = promotionForPanel({ ...promo, weekdays }, 'es')
      expect(p).not.toBeNull()
      expect(p?.weekdays ?? null).toBeNull()
    }
  })

  it('null for an unreadable answer', () => {
    expect(promotionForPanel(null, 'es')).toBeNull()
    expect(promotionForPanel({ ...promo, id: '' }, 'es')).toBeNull()
    expect(promotionForPanel({ ...promo, mindbody_service_ids: ['abc'] }, 'es')).toBeNull()
  })
})

describe('loadPromotionForPanel', () => {
  const answer = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

  it('asks the with-services route and returns the panel promotion', async () => {
    const f = answer(200, { data: promo })
    expect(await loadPromotionForPanel('p-1', 'es', f)).toMatchObject({ id: 'p-1', serviceIds: [49, 61] })
    expect(f).toHaveBeenCalledWith('/api/promotions/p-1/with-services')
  })

  it('the promotion it loads keeps its days, so the date step can hold them', async () => {
    const f = answer(200, { data: { ...promo, weekdays: [1, 2, 3, 4] } })
    expect((await loadPromotionForPanel('p-1', 'es', f))?.weekdays).toEqual([1, 2, 3, 4])
  })

  it('null when the route refuses (409 not bookable online, 404, 410)', async () => {
    expect(await loadPromotionForPanel('p-1', 'es', answer(409, { code: 'not_bookable_online' }))).toBeNull()
    expect(await loadPromotionForPanel('p-1', 'es', answer(404, { error: 'Promotion not found' }))).toBeNull()
    expect(await loadPromotionForPanel('p-1', 'es', answer(410, { error: 'Promotion has expired' }))).toBeNull()
  })

  it('null when the connection fails', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    expect(await loadPromotionForPanel('p-1', 'es', f)).toBeNull()
  })
})
