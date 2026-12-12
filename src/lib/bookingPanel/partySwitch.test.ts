import { describe, it, expect, vi, afterEach } from 'vitest'
import { ALLOWED_EVENTS } from '@/lib/track-events'
import { PARTY_SWITCH, reportPartySwitch } from './partySwitch'

// The funnel shows a couple only from the step after the treatment, so a visitor
// who taps "Para dos", looks and leaves is invisible. The tap itself must reach
// the site's own event store (web_events), which keeps listed events only.

/** A visitor's browser on the live site, as far as the tracker looks at it. */
function browser() {
  const sent: Array<{ url: string; body: Blob }> = []
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    location: { hostname: 'www.mimosaretreat.com', pathname: '/es', search: '' },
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

describe('a tap on "Para mí / Para dos"', () => {
  it('is an event the site keeps', () => {
    expect(PARTY_SWITCH).toBe('party_switch')
    expect(ALLOWED_EVENTS.has(PARTY_SWITCH)).toBe(true)
  })

  it('is sent to the site’s own event store with the side chosen, where the panel was opened and how many treatments are offered for two', async () => {
    const sent = browser()
    reportPartySwitch('es', { party: 'two', entry: 'home', eligible: 14, locationId: 2 })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('/api/track')
    expect(JSON.parse(await sent[0].body.text())).toMatchObject({
      event: 'party_switch',
      locale: 'es',
      device: 'mobile',
      location_id: 2,
      meta: { party: 'two', entry: 'home', eligible: 14 },
    })
  })

  it('records the way back to "Para mí" too', async () => {
    const sent = browser()
    reportPartySwitch('en', { party: 'one', entry: 'menu', eligible: 3 })
    const body = JSON.parse(await sent[0].body.text())
    expect(body).toMatchObject({ event: 'party_switch', locale: 'en', meta: { party: 'one', entry: 'menu', eligible: 3 } })
    expect(body.location_id ?? null).toBeNull()
  })
})
