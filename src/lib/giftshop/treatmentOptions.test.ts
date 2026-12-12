import { describe, it, expect } from 'vitest'
import {
  loadTreatmentCardOptions,
  panamaToday,
  toTreatmentCardOptions,
  treatmentCardsEnabled,
  type PromotionRow,
  type TreatmentSettingsRow,
} from './treatmentOptions'

import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutColumns } from '@/lib/testing/missingColumn'

const row = (o: Partial<TreatmentSettingsRow>): TreatmentSettingsRow =>
  ({ mindbody_service_id: 1, service_name: 'Masaje Relajante', program_id: 4, price: 75, duration: 60, is_visible: true, sort_order: 1, ...o })
const promo = (o: Partial<PromotionRow>): PromotionRow =>
  ({ id: 'p1', title_es: 'Promo Navidad', title_en: null, services: ['Masaje Relajante'], price: '99.00', valid_from: '2026-12-01', valid_until: '2026-12-24', is_active: true, sort_order: 0, ...o })
const names = (rows: TreatmentSettingsRow[]) => toTreatmentCardOptions(rows, [], '2026-12-03').treatments.map((t) => `${t.group}:${t.name}:${t.priceCents}`)
const offered = (p: Partial<PromotionRow>, today = '2026-12-03') => toTreatmentCardOptions([], [promo(p)], today).promotions.length === 1

describe('treatment card options', () => {
  it('offers what the public menu shows, in its order, once per name', () => {
    expect(names([
      row({ mindbody_service_id: 2, service_name: 'Facial Hidratante', program_id: 6, price: 65, sort_order: 2 }),
      row({ mindbody_service_id: 1, sort_order: 1 }),
      row({ mindbody_service_id: 9, sort_order: 5 }),                          // the same massage at the other location
    ])).toEqual(['body:Masaje Relajante:7500', 'facial:Facial Hidratante:6500'])
  })
  it('keeps the same one of two same-name rows whichever order they come in', () => {
    const a = row({ mindbody_service_id: 7, price: 80 })
    const b = row({ mindbody_service_id: 3, price: 75 })
    const kept = (rows: TreatmentSettingsRow[]) => toTreatmentCardOptions(rows, [], '2026-12-03').treatments
    expect(kept([a, b])).toEqual(kept([b, a]))
    expect(kept([a, b])).toEqual([{ id: 3, name: 'Masaje Relajante', priceCents: 7500, durationMinutes: 60, group: 'body' }])
  })
  it('offers add-ons even though the public menu hides them', () => {
    expect(names([row({ service_name: 'Aromaterapia', program_id: 8, price: 10, is_visible: false }),
                  row({ mindbody_service_id: 3, service_name: 'Exfoliación', program_id: 12, price: 15, is_visible: false, sort_order: 2 })]))
      .toEqual(['addon:Aromaterapia:1000', 'addon:Exfoliación:1500'])
  })
  it('never offers a hidden treatment or one without a price', () => {
    expect(names([row({ is_visible: false }), row({ mindbody_service_id: 2, service_name: 'Sin precio', price: null }),
                  row({ mindbody_service_id: 3, service_name: 'Gratis', price: 0 })])).toEqual([])
  })
  it('offers a promotion from its first day to its last, inclusive', () => {
    expect(toTreatmentCardOptions([], [promo({})], '2026-12-03').promotions).toEqual(
      [{ id: 'p1', titleEs: 'Promo Navidad', titleEn: null, services: ['Masaje Relajante'], priceCents: 9900 }])
    expect(offered({}, '2026-12-01')).toBe(true)
    expect(offered({}, '2026-12-24')).toBe(true)
    expect(offered({}, '2026-12-25')).toBe(false)
    expect(offered({}, '2026-11-30')).toBe(false)
    expect(offered({ is_active: false })).toBe(false)
    expect(offered({ price: 0 })).toBe(false)
    expect(offered({ services: [] })).toBe(false)
  })
  it('still offers a promotion on its last evening in Panama', () => {
    const today = panamaToday(new Date('2026-12-25T01:30:00Z'))               // 8:30 pm on the 24th in Panama
    expect(today).toBe('2026-12-24')
    expect(offered({}, today)).toBe(true)
  })
  it('is switched on by a Mindbody card id and by nothing else', () => {
    expect(treatmentCardsEnabled({ treatments_mindbody_giftcard_id: 10121 })).toBe(true)
    for (const off of [null, undefined, {}, { treatments_mindbody_giftcard_id: null }, { treatments_mindbody_giftcard_id: 0 }])
      expect(treatmentCardsEnabled(off as never)).toBe(false)
  })
})

// A link-only promotion (hidden) is reached only from an email's link: it is
// never offered on a gift card. Before 20261212_mailer.sql has added the
// column, every promotion is offered, as today.
describe('link-only promotions and the gift shop', () => {
  it('never offers a hidden promotion', () => {
    expect(offered({ hidden: true })).toBe(false)
    expect(offered({ hidden: false })).toBe(true)
    expect(offered({})).toBe(true)
  })

  const tables = (): FakeTables => ({
    treatment_settings: [],
    promotions: [promo({ id: 'visible', hidden: false }), promo({ id: 'oferta', hidden: true })] as unknown as FakeTables['promotions'],
  })

  it('the read leaves out the hidden one', async () => {
    const options = await loadTreatmentCardOptions(fakeSupabase(tables()), '2026-12-03')
    expect(options.promotions.map((p) => p.id)).toEqual(['visible'])
  })

  it('before the migration (no hidden column): reads again without it and offers every promotion', async () => {
    const asked: string[] = []
    const t = tables()
    for (const r of t.promotions) delete r.hidden
    const db = withoutColumns(fakeSupabase(t), 'promotions', ['hidden'], asked)
    const options = await loadTreatmentCardOptions(db, '2026-12-03')
    expect(options.promotions.map((p) => p.id)).toEqual(['visible', 'oferta'])
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('hidden')
    expect(asked[1]).not.toContain('hidden')
  })

  it('another read error still throws', async () => {
    const db = fakeSupabase(tables(), { readFails: (table) => table === 'promotions' })
    await expect(loadTreatmentCardOptions(db, '2026-12-03')).rejects.toThrow('the database did not answer')
  })
})
