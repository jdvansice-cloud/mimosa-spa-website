import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

// The list behind "Tarjetas online": every gift card sold on the site. For a
// full admin, and for the desk of the branch those sales are recorded at.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@/lib/giftshop/data', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    giftshopAdminClient: () => fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead }),
  }
})

import { GET } from './route'

const list = async () => {
  const res = await GET(new NextRequest('https://mimosa.example/api/admin/giftcards/orders'))
  return { status: res.status, body: await res.json() }
}
const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: null, locationConfigId }
}

beforeEach(() => {
  state.ctx = null
  state.notRead = null
  state.tables = {
    gc_orders: [
      { id: 'gc1', order_number: 'MO-0004AB-G1', status: 'fulfilled', created_at: '2026-12-05T15:00:00.000Z' },
      { id: 'gc2', order_number: 'MO-0005CD-G1', status: 'paid', created_at: '2026-12-05T16:00:00.000Z' },
    ],
    gift_card_serial_config: [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ],
    gc_shop_settings: [{ id: 1, default_mindbody_location_id: 2 }],
  }
  expect(fakeSupabase).toBeTypeOf('function')
})

describe('GET /api/admin/giftcards/orders', () => {
  it('answers 401 to someone who is not a signed-in admin', async () => {
    expect((await list()).status).toBe(401)
  })

  it('lists the cards for a full admin', async () => {
    as(null)

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0005CD-G1', 'MO-0004AB-G1'])
    expect(answer.body.access).toBe('full')
  })

  it('lists them for the desk of the branch the sales are recorded at', async () => {
    as('cfg-sf')

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data).toHaveLength(2)
    // The screen offers that desk only what it may do.
    expect(answer.body.access).toBe('branch')
  })

  it('refuses the desk of the other branch, and shows it no order', async () => {
    as('cfg-cde')

    const answer = await list()

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/ventas online/)
    expect(answer.body.data).toBeUndefined()
  })

  it('shows no order when the access could not be checked', async () => {
    as('cfg-sf')
    state.notRead = 'gc_shop_settings'

    const answer = await list()

    expect(answer.status).toBe(500)
    expect(answer.body.error).toMatch(/No se pudo comprobar/)
    expect(answer.body.data).toBeUndefined()
  })

  // A card bought together with a treatment is recorded at the branch that
  // gives the treatment; a card bought alone carries no branch (the shop's).
  describe('with a card recorded at the other branch', () => {
    beforeEach(() => {
      state.tables.gc_orders.push({
        id: 'gc3', order_number: 'MO-0009ZZ-G1', status: 'fulfilled', mindbody_location_id: 1, created_at: '2026-12-05T17:00:00.000Z',
      })
      state.tables.gc_orders.push({
        id: 'gc4', order_number: 'MO-0010YY-G1', status: 'fulfilled', mindbody_location_id: 2, created_at: '2026-12-05T18:00:00.000Z',
      })
    })

    it('shows the desk only the cards recorded at its own branch', async () => {
      as('cfg-sf')

      const answer = await list()

      expect(answer.body.data.map((o: { order_number: string }) => o.order_number))
        .toEqual(['MO-0010YY-G1', 'MO-0005CD-G1', 'MO-0004AB-G1'])
    })

    it('shows a full admin all of them', async () => {
      as(null)

      const answer = await list()

      expect(answer.body.data).toHaveLength(4)
    })
  })
})
