import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

// The "Emitidas" list: a branch desk starts on its own series but can look at
// every origin (its branch, the other branch, the online shop).

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    createClient: () => fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead }),
  }
})

import { GET } from './route'

const list = async (query = '') => {
  const res = await GET(new NextRequest(`https://mimosa.example/api/admin/giftcards/issued${query}`))
  return { status: res.status, body: await res.json() }
}
const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: null, locationConfigId }
}
const serials = (body: { data: Array<{ serial: string }> }) => body.data.map(r => r.serial).sort()

const card = (id: string, serial: string, config: string | null, extra: Record<string, unknown> = {}) => ({
  id, serial, format: 'gift', buyer_name: 'Ana', recipient_name: 'Luis', amount_cents: 5000,
  gift_card_serial_config_id: config, issued_at: `2026-12-05T1${id.length}:00:00.000Z`, sold_at: null, redeemed_at: null,
  ...extra,
})

afterEach(() => vi.restoreAllMocks())

beforeEach(() => {
  state.ctx = null
  state.notRead = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.tables = {
    gift_cards: [
      card('a', 'PCE-000001', 'cfg-cde'),
      card('b', 'PSF-000001', 'cfg-sf'),
      card('c', 'WEB-000001', 'cfg-online', { buyer_name: 'Marta' }),
    ],
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Mimosa Spa | Costa del Este' },
      { id: 'cfg-sf', location_name: 'Mimosa Spa | San Francisco' },
      { id: 'cfg-online', location_name: 'Mimosa Spa | Tienda' },
    ],
    gc_shop_settings: [{ id: 1, serial_config_id: 'cfg-online' }],
  }
})

describe('GET /api/admin/giftcards/issued', () => {
  it('answers 401 to someone who is not a signed-in admin', async () => {
    expect((await list()).status).toBe(401)
  })

  it('shows a branch desk only its own series by default', async () => {
    as('cfg-cde')

    const { body } = await list()

    expect(serials(body)).toEqual(['PCE-000001'])
    expect(body.ownOrigin).toBe('cfg-cde')
  })

  it('shows a branch desk every origin on origin=all, each with its label', async () => {
    as('cfg-cde')

    const { body } = await list('?origin=all')

    expect(serials(body)).toEqual(['PCE-000001', 'PSF-000001', 'WEB-000001'])
    const label = (serial: string) => body.data.find((r: { serial: string }) => r.serial === serial).origin
    expect(label('PCE-000001')).toBe('Mimosa Spa | Costa del Este')
    expect(label('PSF-000001')).toBe('Mimosa Spa | San Francisco')
    expect(label('WEB-000001')).toBe('Online')
  })

  it('shows the other branch on origin=<its series>, and keeps configId as an alias', async () => {
    as('cfg-cde')

    expect(serials((await list('?origin=cfg-sf')).body)).toEqual(['PSF-000001'])
    expect(serials((await list('?configId=cfg-sf')).body)).toEqual(['PSF-000001'])
  })

  it('finds the card behind a serial typed in the search box whatever its origin', async () => {
    as('cfg-cde')

    const { body } = await list('?q=WEB-000001')

    expect(serials(body)).toEqual(['WEB-000001'])
  })

  it('searches within the series when one is chosen', async () => {
    as('cfg-cde')

    expect(serials((await list('?q=000001&origin=cfg-sf')).body)).toEqual(['PSF-000001'])
    expect((await list('?q=WEB-000001&origin=cfg-sf')).body.data).toEqual([])
  })

  it('shows a full admin everything by default, with no own origin', async () => {
    as(null)

    const { body } = await list()

    expect(serials(body)).toEqual(['PCE-000001', 'PSF-000001', 'WEB-000001'])
    expect(body.ownOrigin).toBeNull()
  })

  it('lists every series as an origin, the shop series as Online', async () => {
    as(null)

    const { body } = await list()

    expect(body.origins).toEqual([
      { id: 'cfg-cde', label: 'Mimosa Spa | Costa del Este' },
      { id: 'cfg-sf', label: 'Mimosa Spa | San Francisco' },
      { id: 'cfg-online', label: 'Online' },
    ])
    expect(body.data.find((r: { serial: string }) => r.serial === 'WEB-000001').origin).toBe('Online')
  })

  it('still answers, with Sin sede, when the series cannot be read, and logs it', async () => {
    as(null)
    state.notRead = 'gift_card_serial_config'

    const { status, body } = await list()

    expect(status).toBe(200)
    expect(body.data.find((r: { serial: string }) => r.serial === 'WEB-000001').origin).toBe('Online')
    expect(body.data.find((r: { serial: string }) => r.serial === 'PCE-000001').origin).toBe('Sin sede')
    expect(body.origins).toEqual([])
    expect(console.error).toHaveBeenCalled()
  })

  it('still answers, with Sin sede for the shop series, when the shop setting cannot be read, and logs it', async () => {
    as(null)
    state.notRead = 'gc_shop_settings'

    const { status, body } = await list()

    expect(status).toBe(200)
    expect(body.data.find((r: { serial: string }) => r.serial === 'PCE-000001').origin).toBe('Mimosa Spa | Costa del Este')
    expect(body.data.find((r: { serial: string }) => r.serial === 'WEB-000001').origin).toBe('Mimosa Spa | Tienda')
    expect(console.error).toHaveBeenCalled()
  })

  it('keeps the status and kind filters and paginates', async () => {
    as(null)
    state.tables.gift_cards[0].sold_at = '2026-12-05T10:00:00.000Z'

    expect(serials((await list('?status=vendida')).body)).toEqual(['PCE-000001'])
    const paged = (await list('?pageSize=2&page=2')).body
    expect(paged.total).toBe(3)
    expect(paged.totalPages).toBe(2)
    expect(paged.data).toHaveLength(1)
  })

  it('keeps the kind filter: Privilege apart from every other card', async () => {
    as(null)
    state.tables.gift_cards[1].format = 'privilege'

    expect(serials((await list('?kind=privilege')).body)).toEqual(['PSF-000001'])
    expect(serials((await list('?kind=gift')).body)).toEqual(['PCE-000001', 'WEB-000001'])
  })
})
