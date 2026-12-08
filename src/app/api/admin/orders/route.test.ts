import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

// The list behind "Ventas online": every order paid on the site. For a full
// admin, for the desk of the branch those sales are recorded at, and, to look
// only, for the desk of the other branch.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@/lib/orders/pipeline', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    ordersAdminClient: () => fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead }),
  }
})

import { GET } from './route'

const list = async () => {
  const res = await GET(new NextRequest('https://mimosa.example/api/admin/orders'))
  return { status: res.status, body: await res.json() }
}
const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: null, locationConfigId }
}

beforeEach(() => {
  state.ctx = null
  state.notRead = null
  state.tables = {
    // A gift-card-only order is recorded at the branch the shop's setting names (2).
    orders: [{ id: 'o1', order_number: 'MO-0004AB', status: 'fulfilled', location_id: 2, total_cents: 5000, created_at: '2026-12-05T15:00:00.000Z' }],
    order_items: [{ id: 'i1', order_id: 'o1', item_type: 'gift_card', name_es: 'Gift Card $50', total_cents: 5000, sort_order: 0 }],
    order_payments: [{ id: 'p1', order_id: 'o1', kind: 'tilopay', amount_cents: 5000, status: 'captured', tilopay_tpt: '6590904' }],
    gc_orders: [{ id: 'gc1', order_number: 'MO-0004AB-G1', status: 'fulfilled' }],
    gift_card_serial_config: [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ],
    gc_shop_settings: [{ id: 1, default_mindbody_location_id: 2 }],
  }
  expect(fakeSupabase).toBeTypeOf('function')
})

describe('GET /api/admin/orders', () => {
  it('says what the caller may do even when there is no order to list', async () => {
    as('cfg-sf')
    state.tables.orders = []

    const answer = await list()

    expect(answer.body).toEqual({ data: [], access: 'branch' })
  })

  it('answers 401 to someone who is not a signed-in admin', async () => {
    expect((await list()).status).toBe(401)
  })

  it('lists the orders, with their lines, payments and cards, for a full admin', async () => {
    as(null)

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data).toHaveLength(1)
    expect(answer.body.data[0]).toMatchObject({ order_number: 'MO-0004AB' })
    expect(answer.body.data[0].items).toHaveLength(1)
    expect(answer.body.data[0].payments).toHaveLength(1)
    expect(answer.body.data[0].gift_card_children.map((c: { order_number: string }) => c.order_number)).toEqual(['MO-0004AB-G1'])
    expect(answer.body.access).toBe('full')
  })

  it('lists them for the desk of the branch the sales are recorded at', async () => {
    as('cfg-sf')

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0004AB'])
    // The screen offers that desk only what it may do.
    expect(answer.body.access).toBe('branch')
  })

  // Customers call either spa about what they bought on the site.
  it('lists them for the desk of the other branch, and tells the screen that desk only looks', async () => {
    as('cfg-cde')

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0004AB'])
    expect(answer.body.data[0].items).toHaveLength(1)
    expect(answer.body.data[0].payments).toHaveLength(1)
    expect(answer.body.access).toBe('view')
  })

  it('refuses a desk whose branch is not known, and shows it no order', async () => {
    as('cfg-gone')

    const answer = await list()

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/ventas online/)
    expect(answer.body.data).toBeUndefined()
  })

  it('shows no order when the access could not be checked', async () => {
    as('cfg-sf')
    state.notRead = 'gift_card_serial_config'

    const answer = await list()

    expect(answer.status).toBe(500)
    expect(answer.body.error).toMatch(/No se pudo comprobar/)
    expect(answer.body.data).toBeUndefined()
  })

  // Once treatments are paid online too, an order with a treatment is recorded
  // at the branch that gives it.
  describe('with an order recorded at the other branch', () => {
    beforeEach(() => {
      state.tables.orders.push({
        id: 'o2', order_number: 'MO-0009ZZ', status: 'fulfilled', location_id: 1, total_cents: 8500, created_at: '2026-12-05T17:00:00.000Z',
      })
    })

    it('shows the desk only the orders recorded at its own branch', async () => {
      as('cfg-sf')

      const answer = await list()

      expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0004AB'])
    })

    it('shows a full admin both', async () => {
      as(null)

      const answer = await list()

      expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0009ZZ', 'MO-0004AB'])
    })

    // A customer may call either spa, whichever branch the order was recorded at.
    it('shows the desk that only looks both', async () => {
      as('cfg-cde')

      const answer = await list()

      expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0009ZZ', 'MO-0004AB'])
    })
  })
})
