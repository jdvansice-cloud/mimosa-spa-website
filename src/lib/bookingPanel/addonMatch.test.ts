import { describe, expect, it } from 'vitest'
import { addonBlurb, addonGroups, couplesExtraLengths, fold, offeredAddons, sharedCategory } from './addonMatch'
import type { ServiceRow } from './services'

const row = (id: number, name: string, durationMinutes = 10, category = '', isAddon = true): ServiceRow => ({
  id,
  name,
  durationMinutes,
  priceCents: 1000,
  isAddon,
  category,
  description: '',
})

const rows = [
  row(1, 'Exfoliacion de pies (10min)'),
  row(2, 'Extra Craneo Facial (15 min)', 15),
  row(3, 'Extra Masaje (10 min)'),
  row(4, 'Extra Masaje de Pies (10min)'),
  row(5, 'Extra Mascarilla Hidratante'),
  row(6, 'Extra Piedras Calientes (25 min)', 25),
  row(7, 'Masaje Piernas Cansadas 20 min', 20),
]
const names = (r: ServiceRow[]) => r.map((x) => x.name)

describe('fold', () => {
  it('lowercases and removes accents', () => {
    expect(fold('Exfoliación')).toBe('exfoliacion')
  })
})

describe('addonGroups', () => {
  it('faciales: craneo facial and mascarilla first, in menu order', () => {
    const g = addonGroups(rows, 'Faciales')
    expect(names(g.first)).toEqual(['Extra Craneo Facial (15 min)', 'Extra Mascarilla Hidratante'])
    expect(g.more).toHaveLength(5)
  })
  it('masajes: only the mascarilla is left for more', () => {
    expect(names(addonGroups(rows, 'Masajes').more)).toEqual(['Extra Mascarilla Hidratante'])
  })
  it('other categories and empty put everything first', () => {
    expect(addonGroups(rows, 'Rituales Mimosa').more).toEqual([])
    expect(addonGroups(rows, '').more).toEqual([])
    expect(addonGroups(rows, '').first).toHaveLength(7)
  })
  it('folds the category', () => {
    expect(addonGroups(rows, 'MASAJES')).toEqual(addonGroups(rows, 'Masajes'))
  })
  it('an unmatched add-on goes to more for Masajes and first elsewhere', () => {
    const r = [...rows, row(8, 'Extra Aromaterapia')]
    expect(names(addonGroups(r, 'Masajes').more)).toContain('Extra Aromaterapia')
    expect(names(addonGroups(r, 'Rituales Mimosa').first)).toContain('Extra Aromaterapia')
  })
})

describe('sharedCategory', () => {
  const main = [row(1, 'A', 60, 'Masajes', false), row(2, 'B', 60, 'Masajes', false), row(3, 'C', 60, 'Faciales', false)]
  it('returns the common category', () => expect(sharedCategory([1, 2], main)).toBe('Masajes'))
  it('is empty when mixed or an id is missing', () => {
    expect(sharedCategory([1, 3], main)).toBe('')
    expect(sharedCategory([1, 99], main)).toBe('')
    expect(sharedCategory([], main)).toBe('')
  })
})

describe('couplesExtraLengths', () => {
  it('lists distinct positive lengths ascending', () => {
    const r = [10, 10, 15, 25, 0].map((m, i) => row(i, 'x', m))
    expect(couplesExtraLengths(r)).toEqual([10, 15, 25])
  })
})

describe('addonBlurb', () => {
  it('takes the first sentence', () => {
    expect(addonBlurb('<p>Prolonga el calor. Diez minutos más.</p>')).toBe('Prolonga el calor.')
  })
  it('cuts a long sentence at a word with an ellipsis', () => {
    const long = Array.from({ length: 40 }, () => 'palabra').join(' ') + '.'
    const out = addonBlurb(long)
    expect(out.length).toBeLessThanOrEqual(141)
    expect(out.endsWith('…')).toBe(true)
  })
  it('is empty for null', () => expect(addonBlurb(null)).toBe(''))
})

describe('offeredAddons', () => {
  const p15 = row(15, 'P', 15, 'Masajes')
  const c15 = row(16, 'C', 15, 'Masajes')
  const x10 = { id: 17, name: 'X', durationMinutes: 10, priceCents: 500, isAddon: true }
  it('adds a chosen add-on the list lacks', () => {
    expect(offeredAddons([p15, c15], [x10], []).map((a) => a.id)).toEqual([15, 16, 17])
    expect(offeredAddons([p15, c15], [x10], [])[2]).toMatchObject({ category: '', description: '' })
  })
  it('drops an id that is a chosen treatment', () => {
    expect(offeredAddons([p15], [], [p15])).toEqual([])
  })
})
