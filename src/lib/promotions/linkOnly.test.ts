import { describe, it, expect } from 'vitest'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { withoutColumns } from '@/lib/testing/missingColumn'
import { isLinkOnlyPromotionTitle } from './linkOnly'

const ROWS = [
  { id: 'p1', title_es: 'Primera visita Arrocha', title_en: 'Arrocha first visit', hidden: true },
  { id: 'p2', title_es: 'Dos x uno', title_en: 'Two for one', hidden: false },
]

describe('isLinkOnlyPromotionTitle', () => {
  it('a link-only promotion, by its Spanish or English title, accents, case and spacing ignored', async () => {
    const db = fakeSupabase({ promotions: ROWS.map((r) => ({ ...r })) })
    expect(await isLinkOnlyPromotionTitle(db, 'Primera visita Arrocha')).toBe(true)
    expect(await isLinkOnlyPromotionTitle(db, '  PRIMERA  vísita arrocha ')).toBe(true)
    expect(await isLinkOnlyPromotionTitle(db, 'Arrocha first visit')).toBe(true)
  })

  it('a listed promotion, an unknown title, an empty or missing one: false', async () => {
    const db = fakeSupabase({ promotions: ROWS.map((r) => ({ ...r })) })
    expect(await isLinkOnlyPromotionTitle(db, 'Dos x uno')).toBe(false)
    expect(await isLinkOnlyPromotionTitle(db, 'Otra')).toBe(false)
    expect(await isLinkOnlyPromotionTitle(db, '  ')).toBe(false)
    expect(await isLinkOnlyPromotionTitle(db, undefined)).toBe(false)
  })

  it('before the migration (no hidden column): false, as before', async () => {
    const db = withoutColumns(fakeSupabase({ promotions: ROWS.map((r) => ({ ...r })) }), 'promotions', ['hidden'])
    expect(await isLinkOnlyPromotionTitle(db, 'Primera visita Arrocha')).toBe(false)
  })

  it('any other failed read throws', async () => {
    const db = fakeSupabase({ promotions: [] }, { readFails: () => true })
    await expect(isLinkOnlyPromotionTitle(db, 'Primera visita Arrocha')).rejects.toThrow('link-only promotions')
  })
})
