import { describe, expect, it } from 'vitest'
import {
  addableTreatments,
  byCategory,
  countLabel,
  displayName,
  includesLabel,
  kindLabel,
  lengthChoices,
  minutesLabel,
  panelTotals,
  promotionTreatments,
  recommendedRows,
  tileOffer,
  toRecommendedIds,
  toggled,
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

describe('step 1\'s sections', () => {
  const main = [
    row(1, 'Mimosa Relax - 60 min', 60, 7900, 'Masajes'),
    row(2, 'Mimosa Relax - 90 min', 90, 10900, 'Masajes'),
    row(3, 'Day Spa - 150 min', 150, 16900, 'Rituales Mimosa'),
    row(4, 'Facial Profundo', 60, 7900, 'Faciales'),
  ]

  describe('recommendedRows', () => {
    it('lists the starred treatments in the length starred, highest price first', () => {
      expect(recommendedRows(main, [2, 4, 3], []).map((r) => r.id)).toEqual([3, 2, 4])
    })

    it('keeps the spa list\'s order among treatments of the same price', () => {
      expect(recommendedRows(main, [4, 1], []).map((r) => r.id)).toEqual([1, 4])
    })

    it('is empty when nothing is starred', () => {
      expect(recommendedRows(main, [], [])).toEqual([])
    })

    it('leaves out a starred treatment the spa\'s list lacks', () => {
      expect(recommendedRows(main, [99, 3], []).map((r) => r.id)).toEqual([3])
    })

    it('leaves out a treatment already chosen, in any length', () => {
      expect(recommendedRows(main, [2, 3], [t(1, 'Mimosa Relax - 60 min', 60, 7900)]).map((r) => r.id)).toEqual([3])
    })

    it('never lists an add-on', () => {
      expect(recommendedRows([{ ...main[0], isAddon: true }], [1], [])).toEqual([])
    })
  })

  describe('kindLabel', () => {
    it('names the kind of a tile in a mixed list', () => {
      expect(kindLabel('Masajes', false)).toBe('Masaje')
      expect(kindLabel('Masajes', true)).toBe('Massage')
      expect(kindLabel('Faciales', false)).toBe('Facial')
      expect(kindLabel('Faciales', true)).toBe('Facial')
      expect(kindLabel('Rituales Mimosa', false)).toBe('Ritual')
      expect(kindLabel('Paquetes de Masajes', false)).toBe('Ritual')
      expect(kindLabel('Rituales Mimosa', true)).toBe('Ritual')
    })

    it('has no word for any other category', () => {
      expect(kindLabel('Eventos', false)).toBeNull()
      expect(kindLabel('', true)).toBeNull()
    })
  })

  describe('tileOffer', () => {
    it('a treatment in two lengths: both lengths and a "from" price', () => {
      expect(tileOffer(main[0], main)).toEqual({ minutes: [60, 90], from: true })
    })

    it('a treatment in one length: that length, its own price', () => {
      expect(tileOffer(main[3], main)).toEqual({ minutes: [60], from: false })
    })

    it('a treatment whose length is not known says no length', () => {
      expect(tileOffer({ ...main[3], durationMinutes: 0 }, [])).toEqual({ minutes: [], from: false })
    })
  })

  it('minutesLabel writes the lengths on one line', () => {
    expect(minutesLabel([60, 90])).toBe('60 · 90 min')
    expect(minutesLabel([60])).toBe('60 min')
    expect(minutesLabel([])).toBe('')
  })

  describe('countLabel', () => {
    it('counts the promotions', () => {
      expect(countLabel('promotions', 1, false)).toBe('1 oferta especial')
      expect(countLabel('promotions', 2, false)).toBe('2 ofertas especiales')
      expect(countLabel('promotions', 1, true)).toBe('1 special offer')
      expect(countLabel('promotions', 3, true)).toBe('3 special offers')
    })

    it('counts the recommendations', () => {
      expect(countLabel('recommended', 6, false)).toBe('6 tratamientos destacados')
      expect(countLabel('recommended', 1, false)).toBe('1 tratamiento destacado')
      expect(countLabel('recommended', 6, true)).toBe('6 featured treatments')
      expect(countLabel('recommended', 1, true)).toBe('1 featured treatment')
    })

    it('counts a category\'s treatments', () => {
      expect(countLabel('category', 11, false)).toBe('11 tratamientos')
      expect(countLabel('category', 1, false)).toBe('1 tratamiento')
      expect(countLabel('category', 11, true)).toBe('11 treatments')
      expect(countLabel('category', 1, true)).toBe('1 treatment')
    })
  })

  it('toggled opens a closed section and closes an open one', () => {
    expect(toggled(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggled(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('toRecommendedIds (the recommended route\'s answer)', () => {
  it('keeps the ids, in the order sent', () => {
    expect(toRecommendedIds({ ids: [201, 101] })).toEqual([201, 101])
  })

  it('drops what is not an id', () => {
    expect(toRecommendedIds({ ids: [101, '102', null, NaN, 1.5, 201] })).toEqual([101, 201])
  })

  it('is empty for an answer without a list', () => {
    expect(toRecommendedIds({ ids: 'x' })).toEqual([])
    expect(toRecommendedIds({ error: 'No disponible' })).toEqual([])
    expect(toRecommendedIds(null)).toEqual([])
  })
})

describe('includesLabel (a promotion card\'s "what is included" toggle)', () => {
  it('says how many treatments it will list', () => {
    expect(includesLabel(5, false, false)).toBe('Ver 5 tratamientos incluidos')
    expect(includesLabel(1, false, false)).toBe('Ver 1 tratamiento incluido')
    expect(includesLabel(5, false, true)).toBe('See the 5 treatments included')
    expect(includesLabel(1, false, true)).toBe('See the 1 treatment included')
  })

  it('offers to hide them once they show', () => {
    expect(includesLabel(5, true, false)).toBe('Ocultar los tratamientos incluidos')
    expect(includesLabel(5, true, true)).toBe('Hide the treatments included')
  })
})
