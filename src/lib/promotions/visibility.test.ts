import { describe, it, expect } from 'vitest'
import { isListedPromotion, normalizeWeekdays, parsePromotionVisibility, visibilityPayload } from './visibility'

describe('isListedPromotion', () => {
  it('a link-only promotion is never listed', () => expect(isListedPromotion({ hidden: true })).toBe(false))
  it('an ordinary one is', () => expect(isListedPromotion({ hidden: false })).toBe(true))
  it('a row read before the column existed is listed, as today', () => expect(isListedPromotion({})).toBe(true))
})

describe('normalizeWeekdays (a stored value as the site reads it)', () => {
  it('keeps the days 0–6, once each, in order', () => expect(normalizeWeekdays([4, 1, 2, 3, 1])).toEqual([1, 2, 3, 4]))
  it('no list, an empty list or a list of nothing usable is any day (null)', () => {
    expect(normalizeWeekdays(null)).toBeNull()
    expect(normalizeWeekdays(undefined)).toBeNull()
    expect(normalizeWeekdays([])).toBeNull()
    expect(normalizeWeekdays([7, -1, 1.5, 'x'])).toBeNull()
    expect(normalizeWeekdays('1,2')).toBeNull()
  })
  it('drops what is not a day and keeps the rest', () => expect(normalizeWeekdays([0, 9, 6])).toEqual([0, 6]))
  it('all seven days is any day (null): one way to say it, so no list "Lunes a domingo" is shown', () => {
    expect(normalizeWeekdays([0, 1, 2, 3, 4, 5, 6])).toBeNull()
    expect(normalizeWeekdays([6, 5, 4, 3, 2, 1, 0, 3])).toBeNull()
    expect(normalizeWeekdays([0, 1, 2, 3, 4, 5, 6, 9])).toBeNull()
  })
  it('six days stay a list', () => expect(normalizeWeekdays([1, 2, 3, 4, 5, 6])).toEqual([1, 2, 3, 4, 5, 6]))
})

describe('parsePromotionVisibility (what the admin route accepts)', () => {
  it('neither field: nothing to write', () => expect(parsePromotionVisibility({ title_es: 'x' })).toEqual({ ok: true, fields: {} }))
  it('hidden as a boolean', () => {
    expect(parsePromotionVisibility({ hidden: true })).toEqual({ ok: true, fields: { hidden: true } })
    expect(parsePromotionVisibility({ hidden: false })).toEqual({ ok: true, fields: { hidden: false } })
  })
  it('refuses hidden that is not a boolean', () => {
    for (const hidden of ['true', 1, null]) expect(parsePromotionVisibility({ hidden }).ok).toBe(false)
  })
  it('weekdays deduped and sorted; an empty list or null is any day', () => {
    expect(parsePromotionVisibility({ weekdays: [4, 3, 2, 1, 4] })).toEqual({ ok: true, fields: { weekdays: [1, 2, 3, 4] } })
    expect(parsePromotionVisibility({ weekdays: [] })).toEqual({ ok: true, fields: { weekdays: null } })
    expect(parsePromotionVisibility({ weekdays: null })).toEqual({ ok: true, fields: { weekdays: null } })
  })
  it('all seven weekdays are stored as any day (null)', () =>
    expect(parsePromotionVisibility({ weekdays: [0, 1, 2, 3, 4, 5, 6] })).toEqual({ ok: true, fields: { weekdays: null } }))
  it('refuses weekdays outside 0–6, not whole, not numbers or not a list', () => {
    for (const weekdays of [[7], [-1], [1.5], ['1'], '1,2', 3, {}]) expect(parsePromotionVisibility({ weekdays }).ok).toBe(false)
  })
})

describe('visibilityPayload (what the admin page sends on save)', () => {
  it('an ordinary new promotion sends neither field, so saving works before the migration', () =>
    expect(visibilityPayload({ hidden: false, weekdays: [] }, null)).toEqual({}))

  it('sends a field that differs from its default', () => {
    expect(visibilityPayload({ hidden: true, weekdays: [] }, null)).toEqual({ hidden: true })
    expect(visibilityPayload({ hidden: false, weekdays: [4, 1, 2, 3] }, null)).toEqual({ weekdays: [1, 2, 3, 4] })
  })

  it('an edit back to the default still sends it, so the stored value is undone', () => {
    expect(visibilityPayload({ hidden: false, weekdays: [] }, { hidden: true, weekdays: [1, 2, 3, 4] })).toEqual({
      hidden: false,
      weekdays: null,
    })
  })

  it('every day ticked is the default: a new promotion sends nothing, an edit of a set list sends null', () => {
    expect(visibilityPayload({ hidden: false, weekdays: [0, 1, 2, 3, 4, 5, 6] }, null)).toEqual({})
    expect(visibilityPayload({ hidden: false, weekdays: [1, 2, 3, 4, 5, 6, 0] }, { hidden: false, weekdays: [1, 2, 3, 4] })).toEqual({
      weekdays: null,
    })
  })

  it('an edit of a promotion read before the migration (no such fields) sends neither when left at the default', () =>
    expect(visibilityPayload({ hidden: false, weekdays: [] }, {})).toEqual({}))
})
