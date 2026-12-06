import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import {
  bookRoute, resetWorld, seedCardPurchase, seedPaidCardPurchase, seedServiceOrder, slotTakenRoute, world,
} from '@/lib/testing/orderPipelineWorld'

// An order the database did not answer for. The order is read in three parts
// (the order, its items, its payments), and again at each step of its run. A
// part that was not answered is not "no such order", "no items" or "no
// payments": the run stops there, the order is left as it was, and whatever
// runs it next (the buyer's page loaded again, the orders cron) does the step
// with the whole order in hand.
//
// The real callback, pipeline, gift card engine and receipt against an
// in-memory database. Only what leaves the process is replaced: see
// lib/testing/orderPipelineWorld.ts.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

// Mindbody, keeping how each sale it was asked to post was paid, and able to
// disagree with the order's total when it is asked to check it.
type Tender = { type: string; cardNumber?: string; customPaymentMethodId?: number; amount: number }
const mindbody = vi.hoisted(() => ({ salesPaidWith: [] as Tender[][], total: null as number | null }))
vi.mock('@/lib/booking/mindbody', async () => {
  const { mindbodyModule } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...mindbodyModule,
    checkoutShoppingCart: async (cart: { test?: boolean; payments: Tender[] }) => {
      const answer = await mindbodyModule.checkoutShoppingCart(cart)
      if (!cart.test) mindbody.salesPaidWith.push(cart.payments)
      return cart.test && mindbody.total !== null ? { GrandTotal: mindbody.total } : answer
    },
  }
})

// `after` only runs inside a request Next is serving. Here it keeps the work,
// so a test can look at the response first and run the rest when it chooses.
const afterTasks = vi.hoisted(() => [] as Array<() => unknown>)
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    afterTasks.push(task)
  },
}))

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { loadOrder, runPaidOrderPipeline } from './pipeline'
import { sendOrderReceipt } from './orderReceipt'
import { GET as checkoutCallback } from '@/app/api/checkout/callback/route'

type Part = 'orders' | 'order_items' | 'order_payments'
/**
 * The `nth` time the order is read from now on, this part of it is not
 * answered. A run reads the order at its start, after its booking (when it
 * made one), before Mindbody's total check, for its invoice, before the sale,
 * before the gift cards, before the receipt (when every card is issued) and
 * at its end.
 */
const notAnswered = (part: Part, nth = 1) => {
  const answers = [...Array<boolean>(nth - 1).fill(true), false]
  if (part === 'orders') world.rowReadsAnswered.orders = answers
  else world.listReadsAnswered[part] = answers
}
// Which read is which, for an order that is already booked and charged (or
// has nothing to book): no read follows a booking.
const BEFORE_TOTAL_CHECK = 2
const BEFORE_SALE = 4
const BEFORE_GIFT_CARDS = 5
const BEFORE_RECEIPT = 6

const database = () => createClient('', '')
/** The run, answered with what it returned or with what it threw. */
const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example').then((outcome) => outcome, (e: unknown) => e)
const order = () => world.tables.orders[0]
const cardPayment = () => world.tables.order_payments[0]
const cards = () => world.tables.gc_orders
const asked = (what: string) => world.calls.filter((c) => c === what).length
const emails = () => world.emails.map((e) => `${e.kind} to ${e.to}`)

const NOT_READ = /could not be read/

const BOOKED_AT = '2026-12-02T20:31:00.000Z'
const CHARGED_AT = '2026-12-02T20:31:05.000Z'
/** A $100 massage whose card was authorized: the hold is on the card, nothing is booked or charged yet. */
const authorizedTreatment = () =>
  seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242' })
/** The same order once it is booked and charged, with its sale still to post. */
const chargedTreatment = (payment: Record<string, unknown> = {}) =>
  seedServiceOrder(
    { status: 'captured', booked_at: BOOKED_AT, captured_at: CHARGED_AT },
    { status: 'captured', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242', ...payment }
  )

/**
 * The run has just booked the appointment and reads the order again before it
 * captures the hold: that read is the one not answered.
 */
function readRightAfterTheBooking(part: Part) {
  it('keeps its booking and is not marked as charged when the read after the booking is the one not answered', async () => {
    authorizedTreatment()
    notAnswered(part, 2)

    const outcome = await run()

    expect(world.calls).toEqual(['book'])
    expect(order()).toMatchObject({ status: 'booked', captured_at: null })
    expect(cardPayment().status).toBe('authorized')
    expect(String(outcome)).toMatch(NOT_READ)
  })

  it('is then captured by the next run, which books nothing again', async () => {
    authorizedTreatment()
    notAnswered(part, 2)
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(asked('book')).toBe(1)
    expect(asked('tilopay:capture')).toBe(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })
}

// The buyer comes back from the payment page. Whether the card is charged at
// once (gift cards only) or held until the appointment is booked is read off
// the order's items; whose payment it is, off its payments.

/** Tilopay sends the buyer back approved. Answers the response, or what the route threw. */
const comeBack = () => {
  const url = new URL('https://mimosa.example/api/checkout/callback')
  const redirect = {
    order: 'MO-0004AB', code: '1', tpt: '6590905', auth: '123456', brand: 'Visa', 'last-digits': '4242',
    OrderHash: 'signed-by-tilopay', returnData: Buffer.from('o1').toString('base64url'),
  }
  for (const [name, value] of Object.entries(redirect)) url.searchParams.set(name, value)
  return checkoutCallback(new NextRequest(url)).then((res) => res, (e: unknown) => e)
}
const afterTheResponse = async () => {
  for (const task of afterTasks.splice(0)) await task()
}
/** The page the route sent the buyer to, when it answered at all. */
const sentTo = (answer: unknown) => (answer instanceof Response ? answer.headers.get('location') : null)
/** Where the callback sends a buyer whose order it could not read (fixed text, nothing about the order). */
const VERIFYING_PAGE = 'https://mimosa.example/es/checkout/error?reason=verifying'
/** A $100 massage; the buyer is still on the payment page. */
const treatmentBeingPaid = () => seedServiceOrder()

function theBuyerLoadsThePageAgain(part: Part) {
  it('is booked and captured when the buyer, back from paying, loads the page again', async () => {
    treatmentBeingPaid()
    notAnswered(part)
    await comeBack()

    const answer = await comeBack()

    expect(sentTo(answer)).toMatch(/\/es\/checkout\/gracias\?o=MO-0004AB/)
    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(order()).toMatchObject({ status: 'captured' })
    expect(cardPayment()).toMatchObject({ status: 'captured', tilopay_tpt: '6590905' })
  })
}

let errors: ReturnType<typeof vi.spyOn>
let log: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  afterTasks.length = 0
  mindbody.salesPaidWith = []
  mindbody.total = null
  vi.stubGlobal('fetch', bookRoute)
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  errors.mockRestore()
  log.mockRestore()
})

// With no items in hand an order looks like one with nothing to book and a
// card that was charged at once (a gift-card-only purchase), or like one with
// no gift card to issue.
describe('a paid order whose items the database did not answer for', () => {
  it('is not marked as charged at the start of its run: nothing is booked, captured or sold', async () => {
    authorizedTreatment()
    notAnswered('order_items')

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'authorized', booked_at: null, captured_at: null, mindbody_sale_id: null })
    expect(cardPayment().status).toBe('authorized')
    expect(String(outcome)).toMatch(NOT_READ)
  })

  it('is booked, captured and sold by the next run', async () => {
    authorizedTreatment()
    notAnswered('order_items')
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls.filter((c) => !c.startsWith('mindbody:payment'))).toEqual([
      'book', 'tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale',
    ])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
    expect(cardPayment().status).toBe('captured')
  })

  readRightAfterTheBooking('order_items')

  // Mindbody's own total is checked before a fiscal document exists. An order
  // that seemed to have no treatment skipped the check.
  it('gets no invoice and no sale before Mindbody has checked its total', async () => {
    chargedTreatment()
    mindbody.total = 120
    notAnswered('order_items', BEFORE_TOTAL_CHECK)

    const outcome = await run()

    expect(asked('invoice')).toBe(0)
    expect(asked('mindbody:sale')).toBe(0)
    expect(String(outcome)).toMatch(NOT_READ)
    // The next run makes the check, and stops on what Mindbody answers.
    expect(await run()).toEqual({ ok: false, reason: 'posting_failed' })
    expect(asked('invoice')).toBe(0)
    expect(asked('mindbody:sale')).toBe(0)
    expect(order().failure_detail).toMatch(/total mismatch/)
  })

  // Nothing runs a finished order again, and its cards have no row of their
  // own yet for the gift card cron to find.
  it('is not finished without its gift cards', async () => {
    seedPaidCardPurchase(1)
    notAnswered('order_items', BEFORE_GIFT_CARDS)

    const outcome = await run()

    expect(order().status).toBe('captured')
    expect(String(outcome)).toMatch(NOT_READ)
  })

  it('has its gift card issued and mailed by the next run, once', async () => {
    seedPaidCardPurchase(1)
    notAnswered('order_items', BEFORE_GIFT_CARDS)
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(cards().map((c) => [c.order_number, c.status])).toEqual([['MO-0004AB-G1', 'fulfilled']])
    expect(emails()).toEqual([
      'gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example',
    ])
    expect(order().status).toBe('fulfilled')
  })

  it('is not taken, when the buyer comes back from paying, for a gift-card-only order charged at once', async () => {
    treatmentBeingPaid()
    notAnswered('order_items')

    const answer = await comeBack()
    await afterTheResponse()

    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'totals_verified', captured_at: null })
    expect(cardPayment().status).toBe('pending')
    // The buyer is told their payment is being verified, not left on a bare error.
    expect(sentTo(answer)).toBe(VERIFYING_PAGE)
  })

  theBuyerLoadsThePageAgain('order_items')
})

// With no payments in hand an order looks like one with no card to capture, no
// hold to release, no gift card that paid part of it and no payment method.
describe('a paid order whose payments the database did not answer for', () => {
  /** Booked, with the hold still to capture: Tilopay could not be reached the first time, and the cron runs it again. */
  const bookedTreatment = () =>
    seedServiceOrder(
      { status: 'booked', booked_at: BOOKED_AT },
      { status: 'authorized', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242' }
    )

  it('is not marked as charged without its hold being captured, and nothing is sold', async () => {
    bookedTreatment()
    notAnswered('order_payments')

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'booked', captured_at: null, mindbody_sale_id: null })
    expect(cardPayment().status).toBe('authorized')
    expect(String(outcome)).toMatch(NOT_READ)
  })

  it('is captured and sold by the next run', async () => {
    bookedTreatment()
    notAnswered('order_payments')
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls.filter((c) => !c.startsWith('mindbody:payment'))).toEqual([
      'tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale',
    ])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
    expect(cardPayment().status).toBe('captured')
  })

  readRightAfterTheBooking('order_payments')

  // The card row is what says a hold was released, when the order's own status
  // was never updated to say so. Such an order is not run at all.
  it('is not booked when its hold was released and only its card row says so', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'voided', tilopay_tpt: '6590905' })
    world.tilopayRefuses = true // as Tilopay does for a hold it no longer has
    notAnswered('order_payments')

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(cardPayment().status).toBe('voided')
    expect(String(outcome)).toMatch(NOT_READ)
    expect(await run()).toEqual({ ok: false, reason: 'not_paid' })
    expect(world.calls).toEqual([])
  })

  // The time was taken while the buyer paid: the hold has to be released, and
  // the run that cancels the order is the one that releases it.
  it('is not cancelled for a lost time with its hold left on the card', async () => {
    vi.stubGlobal('fetch', slotTakenRoute)
    authorizedTreatment()
    notAnswered('order_payments')

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(order().status).toBe('authorized')
    expect(String(outcome)).toMatch(NOT_READ)
    // The next run finds the time taken, and releases the hold as it cancels.
    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })
    expect(world.calls).toEqual(['book', 'tilopay:void'])
    expect(order().status).toBe('cancelled')
    expect(cardPayment().status).toBe('voided')
  })

  // The gift card that paid part of a treatment is drawn down by the sale.
  it('does not have its sale posted as paid in full by card when a gift card paid part of it', async () => {
    chargedTreatment({ amount_cents: 6000 })
    world.tables.order_payments.push({
      id: 'p2', order_id: 'o1', kind: 'gift_card', amount_cents: 4000, status: 'authorized',
      tilopay_tpt: null, tilopay_method: null, mindbody_tender: null, gc_barcode: 'MW-000777',
    })
    notAnswered('order_payments', BEFORE_SALE)

    const outcome = await run()

    expect(mindbody.salesPaidWith).toEqual([])
    expect(String(outcome)).toMatch(NOT_READ)
    // The next run posts it, with the gift card's part taken from the gift card.
    expect(await run()).toEqual({ ok: true })
    expect(mindbody.salesPaidWith).toEqual([[
      { type: 'GiftCard', cardNumber: 'MW-000777', amount: 40 },
      { type: 'Custom', customPaymentMethodId: 7, amount: 60 },
    ]])
    expect(world.tables.order_payments[1].status).toBe('redeemed')
  })

  // A gift card is sold in Mindbody under the method the buyer paid with, and
  // its order keeps the payment's number. Both are copied once, when the
  // card's order is created.
  it('does not have its gift card sold under another payment method', async () => {
    seedCardPurchase(
      1,
      { status: 'captured', captured_at: CHARGED_AT },
      { status: 'captured', tilopay_tpt: '6590904', tilopay_method: '||Amex|0005' }
    )
    notAnswered('order_payments', BEFORE_GIFT_CARDS)

    const outcome = await run()

    expect(cards()).toEqual([])
    expect(String(outcome)).toMatch(NOT_READ)
    // The next run creates the card's order with the payment in hand.
    expect(await run()).toEqual({ ok: true })
    expect(cards().map((c) => [c.mindbody_tender, c.tilopay_tpt])).toEqual([['AMEX Web', '6590904']])
  })

  // The receipt goes once. It never holds the order back: the cards are
  // issued, and the orders cron sends a receipt that did not go out.
  it('does not have its receipt sent without the payment on it', async () => {
    seedPaidCardPurchase(1)
    notAnswered('order_payments', BEFORE_RECEIPT)

    expect(await run()).toEqual({ ok: true })

    expect(emails()).toEqual(['gift to luis@example.com'])
    expect(order().status).toBe('fulfilled')
    // Asked for again, the way the cron asks.
    const paid = await loadOrder(database(), 'o1')
    expect(await sendOrderReceipt(database(), paid!)).toEqual({ sent: true })
    const receipt = world.emails.find((e) => e.kind === 'purchase' && e.to === 'ana@example.com')!
    expect(receipt.html).toContain('4242')
    expect(receipt.html).toContain('6590904')
  })

  it('does not have its buyer, back from a payment that was approved, told that the link is not valid', async () => {
    treatmentBeingPaid()
    notAnswered('order_payments')

    const answer = await comeBack()

    // "We are verifying your payment, do not pay again", with nothing done to the order.
    expect(sentTo(answer)).toBe(VERIFYING_PAGE)
    expect(order().status).toBe('totals_verified')
  })

  theBuyerLoadsThePageAgain('order_payments')
})

describe('a paid order the database did not answer for at all', () => {
  it('is not taken for an order that does not exist', async () => {
    authorizedTreatment()
    notAnswered('orders')

    const outcome = await run()

    expect(outcome).not.toEqual({ ok: false, reason: 'not_found' })
    expect(world.calls).toEqual([])
    expect(String(outcome)).toMatch(NOT_READ)
  })

  it('is still "not found" when the database answers that there is no such order', async () => {
    authorizedTreatment()

    expect(await runPaidOrderPipeline('no-such-order', 'https://mimosa.example')).toEqual({ ok: false, reason: 'not_found' })

    expect(world.calls).toEqual([])
  })

  readRightAfterTheBooking('orders')
})

// The id in a link can arrive mangled (the callback takes it from the address
// the buyer comes back on, and then looks the order up by its number). The
// database answers such a read with an error: what it was asked for is not an
// id at all. That is an answer, and it says no order has it.
describe('an order asked for by something that is not an id', () => {
  /** What PostgREST answers every read of `id = <not a uuid>`. */
  const notAnId = { data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid: "MO-0004AB"' } }
  const databaseAnswering = (answer: unknown) => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      maybeSingle: async () => answer,
      then: (resolve: (a: unknown) => unknown) => Promise.resolve(answer).then(resolve),
    }
    return { from: () => query } as unknown as SupabaseClient
  }

  it('is answered as "no such order", not as an order that could not be read', async () => {
    expect(await loadOrder(databaseAnswering(notAnId), 'MO-0004AB')).toBeNull()
  })
})
