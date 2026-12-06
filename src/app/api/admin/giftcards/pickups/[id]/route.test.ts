import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FakeTables } from '@/lib/testing/fakeSupabase'

// Moving one pick-up card: ready (and the buyer's notice), delivered, undo, notice again.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: string | null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
  // Another desk changes the row between this request's read and its update.
  beforeUpdate: null as null | (() => void),
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    createClient: () => {
      const client = fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead })
      return {
        ...client,
        from: (table: string) => {
          const q = client.from(table) as unknown as Record<string, (...a: unknown[]) => unknown>
          const update = q.update
          q.update = (patch: unknown) => {
            if (table === 'gc_orders' && state.beforeUpdate) {
              const race = state.beforeUpdate
              state.beforeUpdate = null
              race()
            }
            return update(patch)
          }
          return q
        },
      } as unknown as SupabaseClient
    },
  }
})
const mail = vi.hoisted(() => ({
  sent: [] as Array<Record<string, unknown>>,
  fails: false,
  throws: false,
}))
vi.mock('@/lib/email/pickupReady', async (original) => ({
  ...(await original<typeof import('@/lib/email/pickupReady')>()),
  sendPickupReadyEmail: async (d: Record<string, unknown>) => {
    if (mail.throws) throw new Error('mail service exploded')
    mail.sent.push(d)
    return mail.fails ? { ok: false, error: 'down' } : { ok: true }
  },
}))
vi.mock('@/lib/settings', () => ({
  getServerSettings: async () => ({ weekday_open: '09:00', weekday_close: '20:00', weekend_open: '09:00', weekend_close: '18:00' }),
}))

import { POST } from './route'

const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: 'nilka@mimosa.example', locationConfigId }
}
const act = async (id: string, body: Record<string, unknown>) => {
  const res = await POST(
    new NextRequest(`https://mimosa.example/api/admin/giftcards/pickups/${id}`, { method: 'POST', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  )
  return { status: res.status, body: await res.json() }
}
const row = (id = 'g1') => state.tables.gc_orders.find(r => r.id === id)!

const order = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  order_number: 'MO-000200-G1',
  status: 'fulfilled',
  buyer_name: 'Ana Pérez',
  buyer_email: 'ana@example.com',
  recipient_name: 'Luis',
  recipient_email: 'luis@example.com',
  locale: 'en',
  paid_at: '2026-12-09T10:00:00.000Z',
  gift_card_id: 'card-1',
  pickup_config_id: 'cfg-cde',
  pickup_ready_at: null,
  pickup_ready_by: null,
  pickup_ready_notified_at: null,
  pickup_delivered_at: null,
  pickup_delivered_by: null,
  pickup_delivered_to: null,
  ...over,
})

afterEach(() => vi.restoreAllMocks())

beforeEach(() => {
  state.ctx = null
  state.notRead = null
  state.beforeUpdate = null
  mail.sent = []
  mail.fails = false
  mail.throws = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.tables = {
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Costa del Este', mindbody_location_id: 1, is_active: true },
      { id: 'cfg-sf', location_name: 'San Francisco', mindbody_location_id: 2, is_active: true },
    ],
    gc_orders: [order('g1')],
    orders: [{ id: 'o200', order_number: 'MO-000200', status: 'captured' }],
    order_payments: [{ id: 'p200', order_id: 'o200', status: 'captured' }],
  }
})

describe('POST ready', () => {
  it('marks the card ready, says who, and tells the buyer once in the order language', async () => {
    as('cfg-cde')
    const res = await act('g1', { action: 'ready' })
    expect(res).toEqual({ status: 200, body: { ok: true, noticeSent: true } })
    expect(row().pickup_ready_at).toBeTruthy()
    expect(row().pickup_ready_by).toBe('nilka@mimosa.example')
    expect(row().pickup_ready_notified_at).toBeTruthy()
    expect(mail.sent).toEqual([
      {
        to: 'ana@example.com',
        buyerName: 'Ana Pérez',
        branchName: 'Costa del Este',
        branchAddress: 'Star Plaza, in front of Riba Smith',
        branchHours: 'Monday to Friday, 9:00 AM to 8:00 PM · Saturday and Sunday, 9:00 AM to 6:00 PM',
        orderNumber: 'MO-000200',
        locale: 'en',
      },
    ])
  })

  it('sends one email when ready is pressed twice', async () => {
    as('cfg-cde')
    await act('g1', { action: 'ready' })
    const second = await act('g1', { action: 'ready' })
    expect(second.status).toBe(409)
    expect(mail.sent).toHaveLength(1)
  })

  it('lets only one of two desks win when both press at once, and sends one email', async () => {
    as('cfg-cde')
    state.beforeUpdate = () => {
      row().pickup_ready_at = '2026-12-10T09:00:00.000Z'
      row().pickup_ready_by = 'otra@mimosa.example'
    }
    const res = await act('g1', { action: 'ready' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Esta tarjeta ya cambió de estado: actualizar la lista.')
    expect(row().pickup_ready_by).toBe('otra@mimosa.example')
    expect(mail.sent).toHaveLength(0)
  })

  it('keeps the card ready when the email fails, and says the notice was not sent', async () => {
    as('cfg-cde')
    mail.fails = true
    const res = await act('g1', { action: 'ready' })
    expect(res).toEqual({ status: 200, body: { ok: true, noticeSent: false } })
    expect(row().pickup_ready_at).toBeTruthy()
    expect(row().pickup_ready_notified_at).toBeNull()
  })

  it('keeps the card ready when the email throws', async () => {
    as('cfg-cde')
    mail.throws = true
    const res = await act('g1', { action: 'ready' })
    expect(res).toEqual({ status: 200, body: { ok: true, noticeSent: false } })
    expect(row().pickup_ready_at).toBeTruthy()
    expect(row().pickup_ready_notified_at).toBeNull()
  })

  it('sends nothing when marked ready again after an undo: the buyer was already told', async () => {
    as('cfg-cde')
    row().pickup_ready_notified_at = '2026-12-09T12:00:00.000Z'
    const res = await act('g1', { action: 'ready' })
    expect(res.status).toBe(200)
    expect(res.body.noticeSent).toBe(false)
    expect(res.body.alreadyNotified).toBe(true)
    expect(row().pickup_ready_at).toBeTruthy()
    expect(mail.sent).toHaveLength(0)
  })
})

describe('POST delivered', () => {
  it('stores when, who and to whom (trimmed, at most 120 characters)', async () => {
    as('cfg-cde')
    row().pickup_ready_at = '2026-12-09T12:00:00.000Z'
    const res = await act('g1', { action: 'delivered', deliveredTo: `  ${'x'.repeat(130)}  ` })
    expect(res.status).toBe(200)
    expect(row().pickup_delivered_at).toBeTruthy()
    expect(row().pickup_delivered_by).toBe('nilka@mimosa.example')
    expect(row().pickup_delivered_to).toBe('x'.repeat(120))
  })

  it('takes no name as none', async () => {
    as('cfg-cde')
    row().pickup_ready_at = '2026-12-09T12:00:00.000Z'
    expect((await act('g1', { action: 'delivered', deliveredTo: '   ' })).status).toBe(200)
    expect(row().pickup_delivered_to).toBeNull()
  })

  it('refuses a card not yet ready', async () => {
    as('cfg-cde')
    const res = await act('g1', { action: 'delivered' })
    expect(res.status).toBe(409)
    expect(row().pickup_delivered_at).toBeNull()
  })

  it('lets only one of two desks hand it over', async () => {
    as('cfg-cde')
    row().pickup_ready_at = '2026-12-09T12:00:00.000Z'
    state.beforeUpdate = () => {
      row().pickup_delivered_at = '2026-12-10T09:00:00.000Z'
      row().pickup_delivered_by = 'otra@mimosa.example'
    }
    expect((await act('g1', { action: 'delivered', deliveredTo: 'Luis' })).status).toBe(409)
    expect(row().pickup_delivered_by).toBe('otra@mimosa.example')
    expect(row().pickup_delivered_to).toBeNull()
  })
})

describe('POST undo', () => {
  it('takes a delivered card back to ready', async () => {
    as('cfg-cde')
    Object.assign(row(), {
      pickup_ready_at: '2026-12-09T12:00:00.000Z', pickup_ready_notified_at: '2026-12-09T12:00:01.000Z',
      pickup_delivered_at: '2026-12-09T13:00:00.000Z', pickup_delivered_by: 'x@mimosa.example', pickup_delivered_to: 'Luis',
    })
    expect((await act('g1', { action: 'undo' })).status).toBe(200)
    expect(row()).toMatchObject({
      pickup_ready_at: '2026-12-09T12:00:00.000Z',
      pickup_delivered_at: null, pickup_delivered_by: null, pickup_delivered_to: null,
    })
  })

  it('takes a ready card back to be prepared, and remembers the buyer was told', async () => {
    as('cfg-cde')
    Object.assign(row(), {
      pickup_ready_at: '2026-12-09T12:00:00.000Z', pickup_ready_by: 'x@mimosa.example', pickup_ready_notified_at: '2026-12-09T12:00:01.000Z',
    })
    expect((await act('g1', { action: 'undo' })).status).toBe(200)
    expect(row()).toMatchObject({
      pickup_ready_at: null, pickup_ready_by: null, pickup_ready_notified_at: '2026-12-09T12:00:01.000Z',
    })
    expect(mail.sent).toHaveLength(0)
  })

  it('refuses a card still to be prepared', async () => {
    as('cfg-cde')
    expect((await act('g1', { action: 'undo' })).status).toBe(409)
  })

  it('does not undo twice when two desks press at once', async () => {
    as('cfg-cde')
    Object.assign(row(), { pickup_ready_at: '2026-12-09T12:00:00.000Z', pickup_delivered_at: '2026-12-09T13:00:00.000Z' })
    state.beforeUpdate = () => {
      row().pickup_delivered_at = null
    }
    expect((await act('g1', { action: 'undo' })).status).toBe(409)
    expect(row().pickup_ready_at).toBe('2026-12-09T12:00:00.000Z')
  })
})

describe('POST resend_notice', () => {
  it('sends the notice again on a ready card and records it', async () => {
    as('cfg-cde')
    Object.assign(row(), { pickup_ready_at: '2026-12-09T12:00:00.000Z', pickup_ready_notified_at: '2026-12-09T12:00:01.000Z' })
    const res = await act('g1', { action: 'resend_notice' })
    expect(res).toEqual({ status: 200, body: { ok: true, noticeSent: true } })
    expect(mail.sent).toHaveLength(1)
    expect(row().pickup_ready_notified_at).not.toBe('2026-12-09T12:00:01.000Z')
  })

  it('says so when the notice fails again', async () => {
    as('cfg-cde')
    row().pickup_ready_at = '2026-12-09T12:00:00.000Z'
    mail.fails = true
    expect((await act('g1', { action: 'resend_notice' })).body).toEqual({ ok: true, noticeSent: false })
    expect(row().pickup_ready_notified_at).toBeNull()
  })

  it('refuses a card that is not ready', async () => {
    as('cfg-cde')
    expect((await act('g1', { action: 'resend_notice' })).status).toBe(409)
    expect(mail.sent).toHaveLength(0)
  })
})

describe('POST who may', () => {
  it('answers 401 to someone who is not an admin', async () => {
    expect((await act('g1', { action: 'ready' })).status).toBe(401)
  })

  it('refuses the desk of the other spa and leaves the row unchanged', async () => {
    as('cfg-sf')
    const before = { ...row() }
    for (const action of ['ready', 'delivered', 'undo', 'resend_notice']) {
      const res = await act('g1', { action })
      expect(res.status).toBe(403)
      expect(res.body.error).toBe('Esta tarjeta es de otra sede: solo consulta.')
    }
    expect(row()).toEqual(before)
    expect(mail.sent).toHaveLength(0)
  })

  it('refuses a desk on a refunded purchase, and lets a full admin settle it', async () => {
    state.tables.orders[0].status = 'refunded'
    as('cfg-cde')
    const desk = await act('g1', { action: 'ready' })
    expect(desk).toEqual({ status: 403, body: { error: 'Con reembolso: consultar a la gerencia' } })
    expect(row().pickup_ready_at).toBeNull()
    as(null)
    expect((await act('g1', { action: 'ready' })).status).toBe(200)
    expect(row().pickup_ready_by).toBe('nilka@mimosa.example')
  })

  it('counts a refund recorded only on the payment (partial)', async () => {
    state.tables.order_payments[0].status = 'refunded'
    as('cfg-cde')
    expect((await act('g1', { action: 'ready' })).status).toBe(403)
  })

  it('counts a refunded shop order (no bag purchase)', async () => {
    Object.assign(row(), { order_number: 'GC261205-ABCD', status: 'refunded' })
    as('cfg-cde')
    expect((await act('g1', { action: 'ready' })).body.error).toBe('Con reembolso: consultar a la gerencia')
  })

  it('answers 500 and changes nothing when the refunds cannot be read', async () => {
    state.notRead = 'orders'
    as('cfg-cde')
    expect((await act('g1', { action: 'ready' })).status).toBe(500)
    expect(row().pickup_ready_at).toBeNull()
  })

  it('answers 404 for a card that is not to be picked up, or not issued', async () => {
    as(null)
    state.tables.gc_orders.push(order('g2', { pickup_config_id: null }), order('g3', { gift_card_id: null }))
    expect((await act('g2', { action: 'ready' })).status).toBe(404)
    expect((await act('g3', { action: 'ready' })).status).toBe(404)
    expect((await act('nope', { action: 'ready' })).status).toBe(404)
  })

  it('answers 400 to a body that is not an object', async () => {
    as('cfg-cde')
    for (const raw of ['null', '42', '"ready"', '[]']) {
      const res = await POST(
        new NextRequest('https://mimosa.example/api/admin/giftcards/pickups/g1', { method: 'POST', body: raw }),
        { params: Promise.resolve({ id: 'g1' }) },
      )
      expect(res.status).toBe(400)
    }
    expect(row().pickup_ready_at).toBeNull()
  })

  it('refuses an unknown action or a name that is not text', async () => {
    as('cfg-cde')
    expect((await act('g1', { action: 'void' })).status).toBe(400)
    row().pickup_ready_at = '2026-12-09T12:00:00.000Z'
    expect((await act('g1', { action: 'delivered', deliveredTo: 42 })).status).toBe(400)
    expect(row().pickup_delivered_at).toBeNull()
  })
})
