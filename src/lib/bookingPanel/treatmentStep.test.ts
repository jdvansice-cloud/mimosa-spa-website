import { describe, expect, it } from 'vitest'
import {
  addableTreatments,
  byCategory,
  displayName,
  lengthChoices,
  panelTotals,
  promotionTreatments,
} from './treatmentStep'
import type { ServiceRow } from './services'
import type { PanelTreatment } from './types'

const t = (id: number, name: string, min: number, cents: number, isAddon = false): PanelTreatment => ({
  id,
  name,
  durationMinutes: min,
  priceCents: cents,
  isAddon,
})
const row = (id: number, name: string, min: number, cents: number, category: string): ServiceRow => ({
  ...t(id, name, min, cents),
  category,
  description: '',
})

describe('displayName', () => {
  it('drops the minutes part', () => {
    expect(displayName('Mimosa Relax - 60 min')).toBe('Mimosa Relax')
    expect(displayName('Piedras Calientes (90 min)')).toBe('Piedras Calientes')
    expect(displayName('Baño de Luna 120min')).toBe('Baño de Luna')
  })

  it('keeps a name with no minutes, and a name that is only minutes', () => {
    expect(displayName('Facial Hidratante')).toBe('Facial Hidratante')
    expect(displayName('60 min')).toBe('60 min')
  })
})

describe('lengthChoices', () => {
  const relax60 = t(49, 'Mimosa Relax - 60 min', 60, 7900)
  const relax90 = t(50, 'Mimosa Relax - 90 min', 90, 10900)
  const facial = t(51, 'Facial - 50 min', 50, 6400)

  it('lists every length of the treatment, shortest first', () => {
    expect(lengthChoices(relax90, [facial, relax90, relax60])).toEqual([relax60, relax90])
  })

  it('always includes the treatment itself, even when the list lacks it', () => {
    expect(lengthChoices(relax90, [])).toEqual([relax90])
    expect(lengthChoices(relax90, [relax60])).toEqual([relax60, relax90])
  })
})

describe('panelTotals', () => {
  it('adds minutes and tax-exclusive cents of treatments and add-ons', () => {
    expect(
      panelTotals([t(49, 'Relax', 60, 7900)], [t(10, 'Exfoliación', 20, 2900, true)]),
    ).toEqual({ minutes: 80, priceCents: 10800 })
    expect(panelTotals([], [])).toEqual({ minutes: 0, priceCents: 0 })
  })

  it('the footer of a promotion: its treatments at the promotion price, add-ons on top', () => {
    const treatments = [t(49, 'Relax', 60, 7900), t(61, 'Facial', 30, 4000)]
    const promotion = { id: 'p', name: 'Relax + Facial', serviceIds: [49, 61], priceCents: 9900 }
    expect(panelTotals(treatments, [t(10, 'Exfoliación', 20, 2900, true)], promotion)).toEqual({ minutes: 110, priceCents: 12800 })
  })

  it('a promotion without a price, or none: the plain sum, as before', () => {
    const treatments = [t(49, 'Relax', 60, 7900), t(61, 'Facial', 30, 4000)]
    expect(panelTotals(treatments, [], { id: 'p', name: 'P', serviceIds: [49, 61] }).priceCents).toBe(11900)
    expect(panelTotals(treatments, [], null).priceCents).toBe(11900)
  })
})

describe('addableTreatments', () => {
  const main = [
    row(50, 'Mimosa Relax - 90 min', 90, 10900, 'Masajes'),
    row(49, 'Mimosa Relax - 60 min', 60, 7900, 'Masajes'),
    row(51, 'Facial - 50 min', 50, 6400, 'Faciales'),
    row(52, 'Piedras - 60 min', 60, 8500, 'Masajes'),
  ]

  it('offers one row per treatment (its shortest length), in the list order', () => {
    expect(addableTreatments(main, []).map((r) => r.id)).toEqual([49, 51, 52])
  })

  it('leaves out treatments already chosen, in any length', () => {
    expect(addableTreatments(main, [t(50, 'Mimosa Relax - 90 min', 90, 10900)]).map((r) => r.id)).toEqual([
      51, 52,
    ])
  })
})

describe('byCategory', () => {
  it('groups rows by category: Faciales, Masajes, the packages, then the others first seen first', () => {
    const rows = [
      row(1, 'A', 60, 1, 'Masajes'),
      row(2, 'B', 60, 1, 'Faciales'),
      row(3, 'C', 60, 1, 'Masajes'),
      row(4, 'D', 60, 1, ''),
      row(5, 'E', 60, 1, 'Rituales Mimosa'),
      row(6, 'F', 60, 1, 'Otros'),
    ]
    expect(byCategory(rows).map((g) => [g.category, g.rows.map((r) => r.id)])).toEqual([
      ['Faciales', [2]],
      ['Masajes', [1, 3]],
      ['Rituales Mimosa', [5]],
      ['', [4]],
      ['Otros', [6]],
    ])
  })
})

describe('promotionTreatments (step 1 in promotion mode)', () => {
  const relax = t(49, 'Relax', 60, 7900)
  const facial = t(61, 'Facial', 30, 4000)
  const pies = t(70, 'Exfoliación de pies', 20, 1700)
  const promotion = { id: 'p', name: 'Relax + Facial', serviceIds: [49, 61], priceCents: 9900 }

  it('only the promotion\'s own treatments sit under it; an extra one is an ordinary treatment', () =>
    expect(promotionTreatments([relax, pies, facial], promotion)).toEqual({ included: [relax, facial], extras: [pies] }))

  it('without a promotion, or with one of its treatments missing, every treatment is ordinary', () => {
    expect(promotionTreatments([relax, pies], null)).toEqual({ included: [], extras: [relax, pies] })
    expect(promotionTreatments([relax, pies], promotion)).toEqual({ included: [], extras: [relax, pies] })
  })
})
