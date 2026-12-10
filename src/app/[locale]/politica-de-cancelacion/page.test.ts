import { describe, it, expect, vi, beforeEach } from 'vitest'
import { LEGAL_CANCELLATION, LEGAL_CANCELLATION_PREPAID, getCancellationDoc } from '@/content/legal'

const flags = vi.hoisted(() => ({ bookingPanel: false }))
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example', FEATURES: flags }))
vi.mock('@/lib/seo', () => ({ buildPageMetadata: () => ({}) }))

import Page from './page'

const docOf = async (locale: string) => {
  const el = await Page({ params: Promise.resolve({ locale }) })
  return (el as { props: { doc: typeof LEGAL_CANCELLATION.es } }).props.doc
}

describe('the cancellation policy page', () => {
  beforeEach(() => {
    flags.bookingPanel = false
  })

  it('shows the page exactly as written while the booking panel is off', async () => {
    expect(await docOf('es')).toBe(LEGAL_CANCELLATION.es)
    expect(await docOf('en')).toBe(LEGAL_CANCELLATION.en)
  })

  it('adds the prepaid-appointment line after the 24-hour line while the booking panel is on', async () => {
    flags.bookingPanel = true
    for (const lang of ['es', 'en'] as const) {
      const doc = await docOf(lang)
      const base = LEGAL_CANCELLATION[lang].sections[0].body
      expect(doc.sections[0].body).toEqual([base[0], LEGAL_CANCELLATION_PREPAID[lang], base[1]])
      expect(doc.sections.slice(1)).toEqual(LEGAL_CANCELLATION[lang].sections.slice(1))
    }
  })

  it('does not change the shared copy', () => {
    getCancellationDoc('es', true)
    expect(LEGAL_CANCELLATION.es.sections[0].body).toHaveLength(2)
  })
})
