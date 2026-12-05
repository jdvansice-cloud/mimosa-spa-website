import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FakeTables } from '@/lib/testing/fakeSupabase'

// The "Por entregar" list: the pick-up cards of a spa, paid and issued.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: string | null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
  // gc_orders answers as PostgREST does before the migration: the column is not there.
  noPickupColumns: false,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  const { withoutPickupColumns } = await import('@/lib/testing/missingColumn')
  return {
    createClient: () => {
      const client = fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead })
      return state.noPickupColumns ? withoutPickupColumns(client as SupabaseClient) : client
    },
  }
})

import { GET } from './route'

const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: 'staff@mimosa.example', locationConfigId }
}
const list = async (query = '') => {
  const res = await GET(new NextRequest(`https://mimosa.example/api/admin/giftcards/pickups${query}`))
  return { status: res.status, body: await res.json() }
}

// A full admin's spa filter is a gift_card_serial_config id: a uuid.
const SF = '6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b'

const NOW = new Date('2026-12-10T12:00:00.000Z')

const order = (id: string, over: Record<string, unknown>) => ({
  id,
  order_number: `MO-000${id}-G1`,
  status: 'fulfilled',
  item_kind: 'monetary',
  item_name: 'Gift Card $100',
  face_value_cents: 10000,
  total_cents: 10000,
  treatment_names: null,
  buyer_name: 'Ana Pérez',
  buyer_email: 'ana@example.com',
  buyer_phone: '+50760000000',
  recipient_name: 'Luis',
  recipient_email: 'luis@example.com',
  gift_message: 'secret message',
  locale: 'es',
  paid_at: '2026-12-09T10:00:00.000Z',
  gift_card_id: `card-${id}`,
  pickup_config_id: 'cfg-cde',
  pickup_ready_at: null,
  pickup_ready_by: null,
  pickup_ready_notified_at: null,
  pickup_delivered_at: null,
  pickup_delivered_by: null,
  pickup_delivered_to: null,
  refunded_at: null,
  refund_amount_cents: null,
  ...over,
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  state.ctx = null
  state.notRead = null
  state.noPickupColumns = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.tables = {
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Costa del Este', mindbody_location_id: 1, is_active: true },
      { id: SF, location_name: 'San Francisco', mindbody_location_id: 2, is_active: true },
      { id: 'cfg-web', location_name: 'Tienda', mindbody_location_id: 3, is_active: true },
    ],
    gift_cards: ['101', '102', '103', '104', '105', '106', '107', '108', '109'].map(id => ({
      id: `card-${id}`, serial: `WEB-000${id}`, amount_cents: 10000, gift_treatment_names: null,
    })),
    gc_orders: [
      order('101', { paid_at: '2026-12-01T10:00:00.000Z' }), // old: stale
      order('102', { order_number: 'GC261205-ABCD', pickup_config_id: SF, status: 'paid' }),
      order('103', { gift_card_id: null, status: 'paid' }), // not issued yet
      order('104', { pickup_config_id: null }), // not a pick-up card
      order('105', { pickup_ready_at: '2026-12-09T11:00:00.000Z', pickup_delivered_at: '2026-12-09T12:00:00.000Z', pickup_delivered_to: 'Luis' }),
      order('106', {}), // parent refunded
      order('107', {}), // a refund on the parent's payment only
      order('108', { status: 'pending' }), // unpaid
      order('109', { pickup_ready_at: '2026-12-09T11:00:00.000Z' }), // ready, notice not sent
    ],
    orders: [
      { id: 'o101', order_number: 'MO-000101', status: 'captured' },
      { id: 'o106', order_number: 'MO-000106', status: 'refunded' },
      { id: 'o107', order_number: 'MO-000107', status: 'captured' },
      { id: 'o109', order_number: 'MO-000109', status: 'captured' },
    ],
    order_payments: [
      { id: 'p101', order_id: 'o101', status: 'captured' },
      { id: 'p107', order_id: 'o107', status: 'refunded' },
    ],
  }
})

describe('GET /api/admin/giftcards/pickups', () => {
  it('answers 401 to someone who is not an admin', async () => {
    expect((await list()).status).toBe(401)
  })

  it('shows a desk only its own spa, even when it asks for the other one', async () => {
    as('cfg-cde')
    const { status, body } = await list(`?branch=${SF}`)
    expect(status).toBe(200)
    const ids = body.rows.map((r: { id: string }) => r.id)
    expect(ids).toEqual(['101', '106', '107', '109'])
    expect(body.pending).toBe(4)
  })

  it('shows a full admin every spa, and one spa when asked', async () => {
    as(null)
    const all = await list()
    expect(all.body.rows.map((r: { id: string }) => r.id).sort()).toEqual(['101', '102', '106', '107', '109'])
    expect(all.body.pending).toBe(5)
    const sf = await list(`?branch=${SF}`)
    expect(sf.body.rows.map((r: { id: string }) => r.id)).toEqual(['102'])
    expect(sf.body.pending).toBe(1)
  })

  it('gives each row what the list needs, and nothing of the gift itself', async () => {
    as('cfg-cde')
    const row = (await list()).body.rows.find((r: { id: string }) => r.id === '101')
    expect(row).toMatchObject({
      id: '101',
      order_number: 'MO-000101',
      serial: 'WEB-000101',
      item_name: 'Gift Card $100',
      amount_cents: 10000,
      buyer_name: 'Ana Pérez',
      buyer_phone: '+50760000000',
      buyer_email: 'ana@example.com',
      recipient_name: 'Luis',
      paid_at: '2026-12-01T10:00:00.000Z',
      branch_id: 'cfg-cde',
      branch_name: 'Costa del Este',
      state: 'por_preparar',
      refunded: false,
      stale: true,
      notice_not_sent: false,
    })
    expect(JSON.stringify(row)).not.toContain('secret message')
    expect(JSON.stringify(row)).not.toContain('luis@example.com')
    expect(row.may).toEqual({ ready: true, delivered: false, undo: false, resend_notice: false, print_options: true })
  })

  it('flags a card ready whose notice was not sent', async () => {
    as('cfg-cde')
    const row = (await list()).body.rows.find((r: { id: string }) => r.id === '109')
    expect(row.state).toBe('lista')
    expect(row.notice_not_sent).toBe(true)
    expect(row.stale).toBe(false)
  })

  it('marks as refunded a purchase refunded in full, one with a refund on its payment, and a refunded shop order', async () => {
    state.tables.gc_orders.push(order('110', { order_number: 'GC261205-EEEE', status: 'refunded', gift_card_id: 'card-101' }))
    state.tables.gc_orders.push(order('111', { order_number: 'GC261205-FFFF', refund_amount_cents: 2000, gift_card_id: 'card-101' }))
    as(null)
    const rows = (await list()).body.rows as Array<{ id: string; refunded: boolean; may: Record<string, boolean> }>
    const refunded = rows.filter(r => r.refunded).map(r => r.id).sort()
    expect(refunded).toEqual(['106', '107', '110', '111'])
    // A full admin may still settle one.
    expect(rows.find(r => r.id === '106')!.may.ready).toBe(true)
  })

  it('lists delivered cards when asked for them', async () => {
    as('cfg-cde')
    const { body } = await list('?state=entregada')
    expect(body.rows.map((r: { id: string }) => r.id)).toEqual(['105'])
    expect(body.rows[0].pickup_delivered_to).toBe('Luis')
    expect(body.pending).toBe(4)
  })

  it('lists one state when asked', async () => {
    as('cfg-cde')
    const { body } = await list('?state=lista')
    expect(body.rows.map((r: { id: string }) => r.id)).toEqual(['109'])
    expect(body.pending).toBe(4)
  })

  it('answers an empty list, not an error, before the migration has added the columns', async () => {
    as('cfg-cde')
    state.noPickupColumns = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { status, body } = await list()
    expect(status).toBe(200)
    expect(body).toEqual({ rows: [], pending: 0, enabled: false, branches: [], desk: true })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('migration'), expect.anything())
  })

  it('says whether pick-up is on, and names the spas a full admin can filter by', async () => {
    state.tables.gc_shop_settings = [{ id: 1, pickup_enabled: true, serial_config_id: 'cfg-web' }]
    as(null)
    const admin = (await list()).body
    expect(admin.enabled).toBe(true)
    expect(admin.desk).toBe(false)
    expect(admin.branches).toEqual([
      { id: 'cfg-cde', name: 'Costa del Este' },
      { id: SF, name: 'San Francisco' },
    ])
    as('cfg-cde')
    const desk = (await list()).body
    expect(desk.enabled).toBe(true)
    expect(desk.desk).toBe(true)
    expect(desk.branches).toEqual([])
  })

  it('says pick-up is off when the shop setting is off or cannot be read, and still lists the waiting cards', async () => {
    as('cfg-cde')
    state.tables.gc_shop_settings = [{ id: 1, pickup_enabled: false, serial_config_id: 'cfg-web' }]
    const off = (await list()).body
    expect(off.enabled).toBe(false)
    expect(off.pending).toBe(4)
    state.notRead = 'gc_shop_settings'
    expect((await list()).body.enabled).toBe(false)
  })

  describe('?count=1 (the menu)', () => {
    it('answers only the count and whether pick-up is on, scoped like the list', async () => {
      state.tables.gc_shop_settings = [{ id: 1, pickup_enabled: true, serial_config_id: 'cfg-web' }]
      as('cfg-cde')
      expect((await list('?count=1&branch=cfg-sf')).body).toEqual({ pending: 4, enabled: true })
      as(null)
      expect((await list('?count=1')).body).toEqual({ pending: 5, enabled: true })
    })

    it('answers nothing waiting and pick-up off, without a warning, before the migration', async () => {
      as('cfg-cde')
      state.noPickupColumns = true
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { status, body } = await list('?count=1')
      expect(status).toBe(200)
      expect(body).toEqual({ pending: 0, enabled: false })
      expect(warn).not.toHaveBeenCalled()
    })

    it('answers 401 to someone who is not an admin, and 500 when the orders cannot be read', async () => {
      expect((await list('?count=1')).status).toBe(401)
      as('cfg-cde')
      state.notRead = 'gc_orders'
      expect((await list('?count=1')).status).toBe(500)
    })
  })

  it('answers 500 when the orders cannot be read', async () => {
    as('cfg-cde')
    state.notRead = 'gc_orders'
    expect((await list()).status).toBe(500)
  })

  it('answers 500, not a list without refunds, when the refunds cannot be read', async () => {
    as('cfg-cde')
    state.notRead = 'order_payments'
    expect((await list()).status).toBe(500)
  })

  it('ignores a full admin\'s spa filter that is not a uuid, and lists every spa', async () => {
    as(null)
    const { status, body } = await list('?branch=not-a-uuid')
    expect(status).toBe(200)
    expect(body.rows.map((r: { id: string }) => r.id).sort()).toEqual(['101', '102', '106', '107', '109'])
    expect(body.pending).toBe(5)
    expect((await list('?count=1&branch=x%27y')).body.pending).toBe(5)
  })

  it('does not offer to switch the label of a card that is voided', async () => {
    state.tables.gift_cards.find(c => c.id === 'card-101')!.voided_at = '2026-12-09T13:00:00.000Z'
    as('cfg-cde')
    const rows = (await list()).body.rows as Array<{ id: string; may: Record<string, boolean> }>
    expect(rows.find(r => r.id === '101')!.may.print_options).toBe(false)
    expect(rows.find(r => r.id === '109')!.may.print_options).toBe(true)
    as(null)
    const admin = (await list()).body.rows as Array<{ id: string; may: Record<string, boolean> }>
    expect(admin.find(r => r.id === '101')!.may.print_options).toBe(false)
  })
})
