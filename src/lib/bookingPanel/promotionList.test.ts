import { describe, expect, it } from 'vitest'
import { promotionName, toPromotionRows } from './promotionList'

const row = {
  id: 'p1',
  titleEs: 'Day Spa para Mamá',
  titleEn: 'Mom’s Day Spa',
  priceCents: 12900,
  durationMinutes: 120,
  bookableOnline: true,
}

describe('the panel’s promotions list', () => {
  it('keeps the rows the route sent, in its order', () => {
    const rows = toPromotionRows({ promotions: [row, { ...row, id: 'p2', bookableOnline: false, durationMinutes: null }] })
    expect(rows.map((r) => r.id)).toEqual(['p1', 'p2'])
    expect(rows[1]).toMatchObject({ bookableOnline: false, durationMinutes: null })
  })

  it('drops a row it cannot show: no id, no title, no price', () => {
    const rows = toPromotionRows({
      promotions: [{ ...row, id: '' }, { ...row, id: 'p2', titleEs: '  ' }, { ...row, id: 'p3', priceCents: 'x' }, null, row],
    })
    expect(rows.map((r) => r.id)).toEqual(['p1'])
  })

  it('reads nothing from an answer of another shape', () => {
    expect(toPromotionRows(null)).toEqual([])
    expect(toPromotionRows({ promotions: 'no' })).toEqual([])
  })

  it('names a promotion in the page’s language, Spanish when there is no English title', () => {
    expect(promotionName(row, true)).toBe('Mom’s Day Spa')
    expect(promotionName({ ...row, titleEn: null }, true)).toBe('Day Spa para Mamá')
    expect(promotionName(row, false)).toBe('Day Spa para Mamá')
  })
})
