import { describe, expect, it } from 'vitest'
import { promotionDescription, promotionName, toPromotionRows } from './promotionList'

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

describe('a promotion\'s details', () => {
  it('an answer from before the details were sent still lists the promotion', () => {
    expect(toPromotionRows({ promotions: [row] })[0]).toMatchObject({
      id: 'p1',
      descriptionEs: '',
      descriptionEn: '',
      includes: [],
    })
  })

  it('keeps the texts and the names of what it includes, dropping what is not a name', () => {
    const rows = toPromotionRows({
      promotions: [{ ...row, descriptionEs: 'Texto', descriptionEn: 'Text', includes: ['Relax', '', 7, 'Facial ×2', '  '] }],
    })
    expect(rows[0]).toMatchObject({ descriptionEs: 'Texto', descriptionEn: 'Text', includes: ['Relax', 'Facial ×2'] })
  })

  it('a list of includes that is not a list is no list', () => {
    expect(toPromotionRows({ promotions: [{ ...row, includes: 'Relax' }] })[0].includes).toEqual([])
  })

  it('the English text falls back to the Spanish one', () => {
    expect(promotionDescription({ descriptionEs: 'Texto', descriptionEn: '' }, true)).toBe('Texto')
    expect(promotionDescription({ descriptionEs: 'Texto', descriptionEn: 'Text' }, true)).toBe('Text')
    expect(promotionDescription({ descriptionEs: 'Texto', descriptionEn: 'Text' }, false)).toBe('Texto')
  })
})

describe('how many treatments a promotion holds', () => {
  it('keeps the count sent: a treatment held twice counts twice', () => {
    const rows = toPromotionRows({ promotions: [{ ...row, includes: ['Relax ×2', 'Facial ×2'], includedCount: 4 }] })
    expect(rows[0].includedCount).toBe(4)
  })

  it('without a count, counts the names listed', () => {
    expect(toPromotionRows({ promotions: [{ ...row, includes: ['Relax', 'Facial'] }] })[0].includedCount).toBe(2)
    expect(toPromotionRows({ promotions: [row] })[0].includedCount).toBe(0)
  })

  it('never says fewer than the names it lists', () => {
    const rows = toPromotionRows({ promotions: [{ ...row, includes: ['Relax', 'Facial'], includedCount: 1 }] })
    expect(rows[0].includedCount).toBe(2)
    expect(toPromotionRows({ promotions: [{ ...row, includes: ['Relax'], includedCount: 'x' }] })[0].includedCount).toBe(1)
  })
})

describe('a promotion\'s days', () => {
  it('reads the days it is offered on, Monday to Thursday in order', () => {
    expect(toPromotionRows({ promotions: [{ ...row, weekdays: [4, 1, 2, 3] }] })[0].weekdays).toEqual([1, 2, 3, 4])
  })
  it('any day (null) when there are none, or the answer is from before they were sent', () => {
    expect(toPromotionRows({ promotions: [row] })[0].weekdays).toBeNull()
    expect(toPromotionRows({ promotions: [{ ...row, weekdays: null }] })[0].weekdays).toBeNull()
    expect(toPromotionRows({ promotions: [{ ...row, weekdays: [] }] })[0].weekdays).toBeNull()
  })
})
