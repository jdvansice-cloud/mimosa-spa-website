import { describe, it, expect, vi, afterEach } from 'vitest'
import { ALLOWED_EVENTS } from '@/lib/track-events'
import { HERO_CLICK, reportHeroClick } from './heroClick'

// The owner compares the booking button's clicks before and after the gift hero
// goes on. A report that only reaches the page's data layer is one he cannot
// read: it has to reach the site's own event store, which keeps listed events only.

/** A visitor's browser on the live site, as far as the tracker looks at it. */
function browser() {
  const sent: Array<{ url: string; body: Blob }> = []
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    location: { hostname: 'www.mimosaspa.com', pathname: '/es', search: '' },
    matchMedia: () => ({ matches: true }),
  })
  vi.stubGlobal('document', { referrer: '' })
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
  vi.stubGlobal('navigator', {
    sendBeacon: (url: string, body: Blob) => {
      sent.push({ url, body })
      return true
    },
  })
  return sent
}

afterEach(() => vi.unstubAllGlobals())

describe('a click on a homepage hero button', () => {
  it('is an event the site keeps', () => {
    expect(ALLOWED_EVENTS.has(HERO_CLICK)).toBe(true)
  })

  it('is sent to the site’s own event store with the hero, the season and the button', async () => {
    const sent = browser()
    reportHeroClick('es', { hero: 'gift', season: 'dic8', button: 'book' })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('/api/track')
    expect(JSON.parse(await sent[0].body.text())).toMatchObject({
      event: 'hero_click',
      locale: 'es',
      path: '/es',
      device: 'mobile',
      meta: { hero: 'gift', season: 'dic8', button: 'book' },
    })
  })

  it('says which hero was showing when it is today’s booking hero', async () => {
    const sent = browser()
    reportHeroClick('en', { hero: 'booking', button: 'menu' })
    expect(JSON.parse(await sent[0].body.text())).toMatchObject({
      event: 'hero_click',
      locale: 'en',
      meta: { hero: 'booking', button: 'menu' },
    })
  })
})
