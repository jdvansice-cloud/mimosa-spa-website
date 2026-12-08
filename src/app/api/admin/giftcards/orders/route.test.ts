import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

// The list behind "Tarjetas online": every gift card sold on the site. For a
// full admin, for the desk of the branch those sales are recorded at, and, to
// look only, for the desk of the other branch.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
  /** Columns of gc_orders that do not exist yet (their migration has not run). */
  missingColumns: [] as string[],
  /** The column list of every read of gc_orders, in order. */
  asked: [] as string[],
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@/lib/giftshop/data', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  const { withoutColumns } = await import('@/lib/testing/missingColumn')
  return {
    giftshopAdminClient: () =>
      withoutColumns(
        fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead }),
        'gc_orders',
        state.missingColumns,
        state.asked
      ),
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
  state.missingColumns = []
  state.asked = []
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

  // Customers call either spa about what they bought on the site.
  it('lists them for the desk of the other branch, and tells the screen that desk only looks', async () => {
    as('cfg-cde')

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0005CD-G1', 'MO-0004AB-G1'])
    expect(answer.body.access).toBe('view')
  })

  it('refuses a desk whose branch is not known, and shows it no order', async () => {
    as('cfg-gone')

    const answer = await list()

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/ventas online/)
    expect(answer.body.data).toBeUndefined()
  })

  // What a desk needs to answer a customer: who bought, who it is for, and
  // where the gift was sent.
  it('reads the contact of the buyer and of the recipient', async () => {
    as('cfg-cde')

    await list()

    const asked = state.asked[0].split(',').map((c) => c.trim())
    expect(asked).toEqual(
      expect.arrayContaining(['buyer_name', 'buyer_email', 'buyer_phone', 'recipient_name', 'recipient_email', 'recipient_phone'])
    )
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

    // A customer may call either spa, whichever branch the card was recorded at.
    it('shows the desk that only looks all of them', async () => {
      as('cfg-cde')

      const answer = await list()

      expect(answer.body.data.map((o: { order_number: string }) => o.order_number))
        .toEqual(['MO-0010YY-G1', 'MO-0009ZZ-G1', 'MO-0005CD-G1', 'MO-0004AB-G1'])
    })
  })
})

// What became of a card's WhatsApp is shown in the list. Two of its columns
// come with migration 20261207_gc_whatsapp_delivery; the list must load the
// same on a database where that has not run yet.
describe('GET /api/admin/giftcards/orders and the WhatsApp of each card', () => {
  const NEW = ['whatsapp_delivered_at', 'whatsapp_failure_notified_at']
  const columns = (list: string) => list.split(',').map((c) => c.trim())

  it('reads what became of the WhatsApp of each card', async () => {
    as(null)

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(state.asked).toHaveLength(1)
    expect(columns(state.asked[0])).toEqual(
      expect.arrayContaining(['delivery_whatsapp', 'whatsapp_sent_at', 'whatsapp_error', ...NEW])
    )
  })

  it('still lists the cards on a database where the delivery migration has not run', async () => {
    as(null)
    state.missingColumns = NEW

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).toEqual(['MO-0005CD-G1', 'MO-0004AB-G1'])
    expect(state.asked).toHaveLength(2)
    expect(columns(state.asked[1])).toEqual(expect.arrayContaining(['delivery_whatsapp', 'whatsapp_sent_at', 'whatsapp_error']))
    expect(columns(state.asked[1])).not.toEqual(expect.arrayContaining([NEW[0]]))
    expect(columns(state.asked[1])).not.toEqual(expect.arrayContaining([NEW[1]]))
  })

  it('keeps the branch desk to its own cards on that second read too', async () => {
    as('cfg-sf')
    state.missingColumns = NEW
    state.tables.gc_orders.push({ id: 'gc3', order_number: 'MO-0006EF-G1', status: 'fulfilled', created_at: '2026-12-05T17:00:00.000Z', mindbody_location_id: 1 })

    const answer = await list()

    expect(answer.status).toBe(200)
    expect(answer.body.data.map((o: { order_number: string }) => o.order_number)).not.toContain('MO-0006EF-G1')
    expect(answer.body.data).toHaveLength(2)
  })

  it('answers the error of any other failed read, and does not read twice', async () => {
    as(null)
    state.notRead = 'gc_orders'

    const answer = await list()

    expect(answer.status).toBe(500)
    expect(state.asked).toHaveLength(1)
  })
})
