import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

// The buyer comes back from Tilopay on this address. Supabase answers
// `{ data, error }` instead of throwing, and an order the database did not
// answer for is not an order that does not exist: the buyer may have just paid.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  hashValid: true,
  // The email Tilopay signed the return with, when it is not the order's own.
  signedFor: null as string | null,
  // What Tilopay holds for the order when it is asked.
  atTilopay: [] as Array<Record<string, unknown>>,
  notices: [] as string[],
  // Which of the next reads of `gc_orders` the database answers, in order
  // (the read by id, then the look-up by order number). Past the end: answered.
  readsAnswered: [] as boolean[],
  // Which of the next writes to `gc_orders` the database takes, in order.
  writesTaken: [] as boolean[],
  fulfilled: [] as string[],
  consulted: [] as string[],
}))

vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))
vi.mock('@/lib/payments/tilopay', () => ({
  // As the real check: a return validates only with the email it was signed for.
  verifyTilopayHash: (p: { buyerEmail: string }) =>
    state.hashValid || (state.signedFor !== null && p.buyerEmail === state.signedFor),
}))
vi.mock('@/lib/giftshop/data', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  return {
    giftshopAdminClient: () => {
      const db = fake(state.tables as FakeTables, {
        readFails: (table) => table === 'gc_orders' && state.readsAnswered.shift() === false,
        writeFails: (table) => table === 'gc_orders' && state.writesTaken.shift() === false,
      })
      // gc_orders.id is a uuid. Postgres answers a read of `id = <not a uuid>`
      // with an error (22P02), not with "no row": the double does the same.
      return {
        from: (table: string) => {
          const q = db.from(table) as any
          const eq = q.eq
          q.eq = (col: string, v: unknown) => {
            if (table !== 'gc_orders' || col !== 'id' || UUID.test(String(v))) return eq(col, v)
            const notAnId = { data: null, error: { code: '22P02', message: `invalid input syntax for type uuid: "${v}"` } }
            return { single: async () => notAnId, maybeSingle: async () => notAnId }
          }
          return q
        },
      }
    },
  }
})
vi.mock('@/lib/giftshop/fulfillment', () => ({
  fulfillOrder: async (id: string) => {
    state.fulfilled.push(id)
    state.tables.gc_orders.find((o) => o.id === id)!.status = 'fulfilled'
  },
}))
vi.mock('@/lib/orders/paymentRecoveryServices', () => ({
  recoveryServices: () => ({
    consult: async (orderNumber: string) => {
      state.consulted.push(orderNumber)
      return { ok: true, transactions: state.atTilopay }
    },
    notify: async (email: { subject: string }) => {
      state.notices.push(email.subject)
      return true
    },
    sleep: async () => {},
    runPipeline: async () => {},
    fulfill: async (id: string) => {
      state.fulfilled.push(id)
      state.tables.gc_orders.find((o) => o.id === id)!.status = 'fulfilled'
    },
    tenderFor: () => 'Visa/MC Web',
    siteUrl: 'https://mimosa.example',
    now: () => new Date('2026-12-04T15:00:00.000Z'),
  }),
}))

import { GET } from './route'

const ORDER_ID = '0b6f0c5e-3a52-4c1b-9d0e-6f1a2b3c4d5e'
const ORDER_NUMBER = 'GC261204-0007AB'
const VERIFYING_PAGE = 'https://mimosa.example/es/giftcards/error?reason=verifying'
const INVALID_PAGE = 'https://mimosa.example/es/giftcards/error?reason=invalid'
const NOT_FOUND_PAGE = 'https://mimosa.example/es/giftcards/error?reason=notfound'
const THANK_YOU_PAGE = `https://mimosa.example/es/giftcards/gracias?o=${ORDER_NUMBER}&k=`

const asReturnData = (id: string) => Buffer.from(id).toString('base64url')

/** The redirect Tilopay sends the buyer back on; `null` leaves a parameter out. */
const hit = (params: Record<string, string | null> = {}) => {
  const url = new URL('https://mimosa.example/api/giftcards/checkout/callback')
  const all = {
    returnData: asReturnData(ORDER_ID), order: ORDER_NUMBER, code: '1',
    description: 'Transaccion aprobada', auth: '123456', tpt: '6590904', OrderHash: 'signed-by-tilopay',
    ...params,
  }
  for (const [k, v] of Object.entries(all)) if (v !== null) url.searchParams.set(k, v)
  return GET(new NextRequest(url))
}
const location = (res: Response) => res.headers.get('location') ?? ''
const order = () => state.tables.gc_orders[0]
/** Everything the route wrote to the log, one line per call. */
const logged = (spy: MockInstance<typeof console.error>) => spy.mock.calls.map((call) => call.join(' '))

let errors: MockInstance<typeof console.error>

beforeEach(() => {
  state.tables = {
    gc_orders: [{
      id: ORDER_ID, order_number: ORDER_NUMBER, status: 'pending', total_cents: 10000,
      buyer_email: 'ana@example.com', locale: 'es', paid_at: null, tilopay_tpt: null, tilopay_auth: null,
      fulfillment_error: null, updated_at: '2026-12-04T14:50:00.000Z',
    }],
  }
  state.hashValid = true
  state.signedFor = null
  state.atTilopay = []
  state.notices = []
  state.readsAnswered = []
  state.writesTaken = []
  state.fulfilled = []
  state.consulted = []
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Make sure nothing below is checking the test double instead of the route.
  expect(fakeSupabase).toBeTypeOf('function')
})
afterEach(() => {
  errors.mockRestore()
})

describe('GET /api/giftcards/checkout/callback for an order that is read', () => {
  it('takes an approved payment, issues the card and shows the thank-you page', async () => {
    const res = await hit()

    expect(res.status).toBe(303)
    expect(location(res)).toContain(THANK_YOU_PAGE)
    expect(order()).toMatchObject({ status: 'fulfilled', tilopay_tpt: '6590904' })
    expect(state.fulfilled).toEqual([ORDER_ID])
    expect(logged(errors)).toEqual([])
  })
})

describe('GET /api/giftcards/checkout/callback when the order cannot be read', () => {
  it('tells a buyer whose payment was approved that it is being verified, not that the order was not found', async () => {
    state.readsAnswered = [false, false]

    const res = await hit()

    expect(res.status).toBe(303)
    expect(location(res)).toBe(VERIFYING_PAGE)
  })

  it('does nothing to the order, and asks nobody about it', async () => {
    state.readsAnswered = [false, false]

    await hit()

    expect(order()).toMatchObject({ status: 'pending', paid_at: null, tilopay_tpt: null })
    expect(state.fulfilled).toEqual([])
    expect(state.consulted).toEqual([])
  })

  it('says so in the log, with the order number and what the database answered', async () => {
    state.readsAnswered = [false, false]

    await hit()

    expect(logged(errors)).toHaveLength(1)
    expect(logged(errors)[0]).toContain('the order could not be read')
    expect(logged(errors)[0]).toContain(ORDER_NUMBER)
    expect(logged(errors)[0]).toContain('the database did not answer')
  })

  it('does not take an unanswered read by id for "no such order" when the number on the link finds nothing', async () => {
    state.readsAnswered = [false]

    const res = await hit({ order: 'GC261204-FFFFFF' })

    expect(location(res)).toBe(VERIFYING_PAGE)
  })

  it('does not take an unanswered read by id for "no such order" when the link carries no order number', async () => {
    state.readsAnswered = [false]

    const res = await hit({ order: null })

    expect(location(res)).toBe(VERIFYING_PAGE)
  })

  it('shows the same page when the link carries no id and the look-up by number is not answered', async () => {
    state.readsAnswered = [false]

    const res = await hit({ returnData: null })

    expect(location(res)).toBe(VERIFYING_PAGE)
  })

  it('tells a buyer whose redirect claims no approval that the payment could not be verified, and leaves the order as it was', async () => {
    state.readsAnswered = [false, false]

    const res = await hit({ code: '3', description: 'Transaccion rechazada' })

    expect(location(res)).toBe(INVALID_PAGE)
    expect(order().status).toBe('pending')
  })

  it('finishes the order when the same link is opened again and the database answers', async () => {
    state.readsAnswered = [false, false]
    await hit()

    const res = await hit()

    expect(location(res)).toContain(THANK_YOU_PAGE)
    expect(order().status).toBe('fulfilled')
    expect(state.fulfilled).toEqual([ORDER_ID])
  })

  it('still finds the order by its number when only the read by id is not answered', async () => {
    state.readsAnswered = [false]

    const res = await hit()

    expect(location(res)).toContain(THANK_YOU_PAGE)
    expect(state.fulfilled).toEqual([ORDER_ID])
    expect(logged(errors)).toEqual([])
  })
})

describe('GET /api/giftcards/checkout/callback for an order the database answers it does not have', () => {
  it('says the order was not found', async () => {
    const res = await hit({ returnData: asReturnData('11111111-2222-4333-8444-555555555555'), order: 'GC261204-FFFFFF' })

    expect(location(res)).toBe(NOT_FOUND_PAGE)
    expect(logged(errors)).toEqual([])
  })

  it('says the same for a link whose id is not an id at all', async () => {
    const res = await hit({ returnData: asReturnData('not-an-id'), order: null })

    expect(location(res)).toBe(NOT_FOUND_PAGE)
    expect(logged(errors)).toEqual([])
  })

  it('finds the order by its number when the id on the link is not an id at all', async () => {
    const res = await hit({ returnData: asReturnData('not-an-id') })

    expect(location(res)).toContain(THANK_YOU_PAGE)
    expect(state.fulfilled).toEqual([ORDER_ID])
  })
})

describe('GET /api/giftcards/checkout/callback when taking an approved order is not answered', () => {
  it('issues nothing, and says so in the log with the order number', async () => {
    state.writesTaken = [false]

    const res = await hit()

    expect(state.fulfilled).toEqual([])
    expect(order()).toMatchObject({ status: 'pending', tilopay_tpt: null })
    expect(logged(errors)).toHaveLength(1)
    expect(logged(errors)[0]).toContain(`${ORDER_NUMBER} could not be taken as paid`)
    expect(logged(errors)[0]).toContain('the database did not take the write')
    // The redirect was verified and approved: the payment is real, and the
    // cron's payment check takes the order from Tilopay's own record.
    expect(location(res)).toContain(THANK_YOU_PAGE)
  })
})

// Seen on 6 and 7 Dec 2026 on the bag's return (/api/checkout/callback): the
// payment page lets the buyer change the email the site sent, and the return is
// then signed for the one Tilopay holds. The same rule here.
describe('GET /api/giftcards/checkout/callback signed for the email the buyer left on the payment page', () => {
  const AT_TILOPAY = 'ana.trabajo@example.com'
  const heldAtTilopay = (email: string) => [{
    id: '6590904', orderNumber: `ABCDEFGHI-${ORDER_NUMBER}`, amountCents: 10000, currency: 'USD', code: '1',
    description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
    environment: 'Production', type: 'Payment', date: '2026-12-04 09:58:00', email,
  }]

  beforeEach(() => {
    state.hashValid = false
    state.signedFor = AT_TILOPAY
    state.atTilopay = heldAtTilopay(AT_TILOPAY)
  })

  it('takes the payment, issues the card and shows the thank-you page, as for any verified payment', async () => {
    const res = await hit()

    expect(res.status).toBe(303)
    expect(location(res)).toContain(THANK_YOU_PAGE)
    expect(order()).toMatchObject({ status: 'fulfilled', tilopay_tpt: '6590904', tilopay_auth: '123456' })
    expect(state.fulfilled).toEqual([ORDER_ID])
    expect(state.consulted).toEqual([ORDER_NUMBER])
  })

  // The notice is for a payment the site could not verify. This one it did.
  it('sends staff no notice and logs no failed signature', async () => {
    await hit()

    expect(state.notices).toEqual([])
    expect(logged(errors)).toEqual([])
  })

  it('shows the thank-you page again when the same return is opened again, and issues nothing twice', async () => {
    await hit()

    const again = await hit()

    expect(location(again)).toContain(THANK_YOU_PAGE)
    expect(state.fulfilled).toEqual([ORDER_ID])
  })

  // Only a signature earns the thank-you page: what Tilopay holds is a
  // candidate for the check, never the proof.
  it('keeps to the old way for a return signed for neither email: Tilopay decides, the page says "verifying"', async () => {
    state.signedFor = 'someone.else@example.com'

    const res = await hit()

    expect(location(res)).toBe(`https://mimosa.example/es/giftcards/error?o=${ORDER_NUMBER}&reason=verifying`)
    // Asked once: the same answer serves the signature and the order.
    expect(state.consulted).toEqual([ORDER_NUMBER])
    expect(order().status).toBe('fulfilled')
    expect(state.notices).toHaveLength(1)
    expect(logged(errors).join('\n')).toContain(`hash mismatch for ${ORDER_NUMBER}`)
  })

  describe('for an order that is already paid', () => {
    const INVALID = `https://mimosa.example/es/giftcards/error?o=${ORDER_NUMBER}&reason=invalid`
    beforeEach(() => {
      Object.assign(order(), { status: 'fulfilled', tilopay_tpt: '6590904', tilopay_auth: '123456' })
    })

    it('does not ask Tilopay for a return that does not name the payment the order took', async () => {
      const res = await hit({ auth: '000000' })

      expect(state.consulted).toEqual([])
      expect(location(res)).toBe(INVALID)
    })

    it('does not show the thank-you page for a return that names the payment and is signed for neither email', async () => {
      state.signedFor = 'someone.else@example.com'

      const res = await hit()

      expect(location(res)).toBe(INVALID)
    })
  })
})
