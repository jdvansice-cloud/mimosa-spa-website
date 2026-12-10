import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  bookRoute, listedOrder, resetWorld, seedGiftCardOrder, seedMixedOrder, seedServiceOrder, slotTakenRoute, world,
} from '@/lib/testing/orderPipelineWorld'

// The real pipeline against an in-memory database. Only what leaves the
// process is replaced: see lib/testing/orderPipelineWorld.ts.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/giftshop/fulfillment', async () => (await import('@/lib/testing/orderPipelineWorld')).fulfillmentModule)
vi.mock('@/lib/orders/orderReceipt', async () => (await import('@/lib/testing/orderPipelineWorld')).orderReceiptModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)

import { runPaidOrderPipeline } from './pipeline'
import { recoverOrderPayment, type RecoveryServices } from './paymentRecovery'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { holdNotReleased } from './paidStatus'
import { stuckOrders } from './stuckOrders'
import { SITE_URL } from '@/lib/nav'

const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example')
const order = () => world.tables.orders[0]

beforeEach(() => {
  resetWorld()
  vi.stubGlobal('fetch', bookRoute)
})
afterEach(() => vi.unstubAllGlobals())

describe('runPaidOrderPipeline on an order nobody paid for', () => {
  it('does not issue the gift card of an order whose card was declined', async () => {
    seedGiftCardOrder({ status: 'totals_verified', failure_code: 'auth_declined' }, { status: 'failed' })

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(world.tables.gc_orders).toEqual([])
    expect(order()).toMatchObject({ status: 'totals_verified', failure_code: 'auth_declined', captured_at: null })
    expect(outcome).toEqual({ ok: false, reason: 'not_paid' })
  })

  it.each(['draft', 'totals_verified', 'expired', 'cancelled', 'refunded'])(
    'leaves a gift-card order in status %s as it is',
    async (status) => {
      seedGiftCardOrder({ status })

      expect(await run()).toEqual({ ok: false, reason: 'not_paid' })

      expect(world.calls).toEqual([])
      expect(world.tables.gc_orders).toEqual([])
      expect(order().status).toBe(status)
    }
  )

  it('does not book or post a service order whose slot was lost and whose hold was released', async () => {
    seedServiceOrder({ status: 'cancelled', failure_code: 'slot_lost_voided' }, { status: 'voided' })

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'cancelled', booked_at: null, captured_at: null, mindbody_sale_id: null })
    expect(outcome).toEqual({ ok: false, reason: 'not_paid' })
  })
})

describe('runPaidOrderPipeline on a paid order', () => {
  const paidGiftCardOrder = () =>
    seedGiftCardOrder(
      { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z' },
      { status: 'captured', tilopay_tpt: '6590904' }
    )

  it('issues the gift card of an order whose card was charged', async () => {
    paidGiftCardOrder()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['invoice', 'giftcard:issue MO-0004AB-G1', 'receipt'])
    expect(world.tables.gc_orders).toHaveLength(1)
    expect(world.tables.gc_orders[0]).toMatchObject({
      order_number: 'MO-0004AB-G1', status: 'fulfilled', paid_at: '2026-12-02T20:31:00.000Z', tilopay_tpt: '6590904',
    })
    expect(order().status).toBe('fulfilled')
  })

  it('issues nothing twice when a finished order is run again', async () => {
    paidGiftCardOrder()
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls.filter((c) => c.startsWith('giftcard:issue'))).toEqual(['giftcard:issue MO-0004AB-G1'])
    expect(world.tables.gc_orders).toHaveLength(1)
    expect(order().status).toBe('fulfilled')
  })

  it('books, captures and posts a service order whose card was authorized', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['book', 'tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
    expect(order().booked_at).toBeTruthy()
    expect(order().captured_at).toBeTruthy()
  })
})

// The booking route books for the client a request names only when the request
// carries the site's own credential (CRON_SECRET); the stand-in checks it too
// whenever the secret is set, and answers 401 without it.
describe('runPaidOrderPipeline and the booking route', () => {
  afterEach(() => vi.unstubAllEnvs())

  it("books the order's client with the site's own credential", async () => {
    vi.stubEnv('CRON_SECRET', 'the-cron-secret')
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return bookRoute(url, init)
    })
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await run()).toEqual({ ok: true })

    expect(world.calls[0]).toBe('book')
    expect(bodies).toEqual([expect.objectContaining({ clientId: 100 })])
  })

  // The origin a run is given comes from the request's Host: the credential
  // must go only to the site's own address.
  it("sends the credential to the site's own address, never to the origin it was given", async () => {
    vi.stubEnv('CRON_SECRET', 'the-cron-secret')
    const sent: Array<{ url: string; authorization: string | null }> = []
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      sent.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') })
      return bookRoute(url, init)
    })
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await runPaidOrderPipeline('o1', 'https://someone-else.example')).toEqual({ ok: true })

    expect(sent).toEqual([{ url: `${SITE_URL}/api/mindbody/book`, authorization: 'Bearer the-cron-secret' }])
    expect(SITE_URL).not.toContain('someone-else.example')
  })

  // The book route did not take the credential (CRON_SECRET missing on one
  // side): nothing was booked, so nothing is captured, and the hold is left
  // on the card for the cron and the admin list, not released.
  it('stops with posting_failed when the book route refuses the credential, leaving the hold and voiding nothing', async () => {
    vi.stubEnv('CRON_SECRET', 'the-cron-secret')
    // The request goes out without the credential.
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) =>
      bookRoute(url, { ...init, headers: { 'Content-Type': 'application/json' } })
    )
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await run()).toEqual({ ok: false, reason: 'posting_failed' })

    expect(world.calls).toEqual(['book refused'])
    expect(order()).toMatchObject({ status: 'authorized', failure_code: 'posting_failed', booked_at: null, captured_at: null })
    expect(String(order().failure_detail)).toContain('book route 401')
    expect(world.tables.order_payments[0].status).toBe('authorized')
    expect(world.tables.order_items[0].mindbody_appointment_ids).toBeNull()
  })
})

// The checkout callback answers the buyer once the booking and the money are
// settled, and runs the rest after its response.
describe('runPaidOrderPipeline asked to stop once the order is charged', () => {
  const settle = () => runPaidOrderPipeline('o1', 'https://mimosa.example', { stopOnceCharged: true })

  it('books and captures a service order, and posts or invoices nothing yet', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await settle()).toEqual({ ok: true })

    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order()).toMatchObject({ status: 'captured', mindbody_sale_id: null })
    expect(order().booked_at).toBeTruthy()
    expect(order().captured_at).toBeTruthy()
  })

  it('leaves the rest to the next run, which books and captures nothing again', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })
    await settle()
    world.calls = []

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })

  it('issues no gift card yet', async () => {
    seedMixedOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await settle()).toEqual({ ok: true })

    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(world.tables.gc_orders).toEqual([])
  })

  it('still says so when the time was taken, and releases the hold', async () => {
    vi.stubGlobal('fetch', slotTakenRoute)
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await settle()).toEqual({ ok: false, reason: 'slot_lost' })

    expect(world.calls).toEqual(['book', 'tilopay:void'])
    expect(order().status).toBe('cancelled')
  })

  it('still says so when the capture is refused', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })
    world.tilopayRefuses = true

    expect(await settle()).toEqual({ ok: false, reason: 'capture_failed' })

    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null })
  })
})

describe('runPaidOrderPipeline on an order the cron picks up again', () => {
  it('posts the sale of an invoiced order whose first attempt at Mindbody failed', async () => {
    seedServiceOrder(
      {
        status: 'invoiced', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
        failure_code: 'posting_failed', posting_attempts: 1,
      },
      { status: 'captured', tilopay_tpt: '6590905' }
    )

    expect(await run()).toEqual({ ok: true })

    // Charged once already: nothing is booked or captured again.
    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, mindbody_sale_id: 9001, posting_attempts: 2 })
  })

  it('issues the gift card of a posted order whose run died right after the sale, and posts nothing twice', async () => {
    seedMixedOrder(
      {
        status: 'posted', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
        mindbody_sale_id: 9001, posting_attempts: 1,
      },
      { status: 'captured', tilopay_tpt: '6590905' }
    )

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['invoice', 'giftcard:issue MO-0004AB-G1', 'receipt'])
    expect(world.tables.gc_orders).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, posting_attempts: 1 })
  })
})

// Posting a sale to Mindbody has no deduplication, so before a second attempt
// the pipeline looks for a sale the first one may have left: same client, same
// total, made since the day the card was charged. Mindbody keeps its sales in
// the spa's local time and the order's dates are UTC: from 7 pm in Panama the
// UTC date is already tomorrow.
describe('runPaidOrderPipeline when the first attempt may have posted the sale', () => {
  const seedSecondAttempt = (capturedAt: string) =>
    seedServiceOrder(
      { status: 'invoiced', booked_at: capturedAt, captured_at: capturedAt, failure_code: 'posting_failed', posting_attempts: 1 },
      { status: 'captured', tilopay_tpt: '6590905' }
    )
  const saleAt = (localTime: string) => ({ Id: 7777, SaleDateTime: localTime, ClientId: '100', Payments: [{ Amount: 100 }] })

  it('finds the sale of an order charged in the afternoon and does not post it again', async () => {
    seedSecondAttempt('2026-12-02T20:31:05.000Z') // 3:31 pm in Panama
    world.mindbodySales = [saleAt('2026-12-02T15:31:12')]

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).not.toContain('mindbody:sale')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 7777, posting_attempts: 1 })
  })

  it('finds the sale of an order charged in the evening, when the UTC date is already the next day', async () => {
    seedSecondAttempt('2026-12-03T00:30:00.000Z') // 7:30 pm on December 2 in Panama
    world.mindbodySales = [saleAt('2026-12-02T19:30:07')]

    expect(await run()).toEqual({ ok: true })

    expect(world.salesLookups).toEqual(['2026-12-02'])
    expect(world.calls).not.toContain('mindbody:sale')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 7777, posting_attempts: 1 })
  })

  it('posts the sale when Mindbody has none for this client and total', async () => {
    seedSecondAttempt('2026-12-03T00:30:00.000Z')
    world.mindbodySales = [{ ...saleAt('2026-12-02T19:30:07'), ClientId: '200' }]

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toContain('mindbody:sale')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, posting_attempts: 2 })
  })
})

describe('runPaidOrderPipeline and a failure left by an earlier attempt', () => {
  const paidAt = { booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z' }
  const firstAttempt = {
    failure_code: 'posting_failed',
    failure_detail: "gc child insert failed: Could not find the 'gift_treatment_names' column of 'gc_orders' in the schema cache",
  }

  it('no longer says "failed" on a gift-card order that finishes on a later attempt', async () => {
    seedGiftCardOrder(
      { status: 'captured', captured_at: paidAt.captured_at, ...firstAttempt },
      { status: 'captured', tilopay_tpt: '6590904' }
    )

    expect(await run()).toEqual({ ok: true })

    expect(world.tables.gc_orders[0]).toMatchObject({ order_number: 'MO-0004AB-G1', status: 'fulfilled' })
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, failure_detail: null })
  })

  // What the database holds for an order finished before this fix: complete,
  // and still carrying the first attempt's failure.
  it('clears it from an order that is already finished, and issues nothing again', async () => {
    seedGiftCardOrder(
      { status: 'fulfilled', captured_at: paidAt.captured_at, ...firstAttempt },
      { status: 'captured', tilopay_tpt: '6590904' }
    )
    world.tables.gc_orders = [{ id: 'g1', order_number: 'MO-0004AB-G1', status: 'fulfilled' }]

    expect(await run()).toEqual({ ok: true })

    expect(world.calls.filter((c) => c.startsWith('giftcard:issue'))).toEqual([])
    expect(world.tables.gc_orders).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, failure_detail: null })
  })

  // The invoice never holds an order back, so this one finishes. It is still
  // owed, and the failure is what lets the admin list offer to run it again.
  it('keeps "invoice failed" on an order that finishes while its invoice cannot be issued', async () => {
    seedServiceOrder(
      { status: 'posted', ...paidAt, mindbody_sale_id: 9001, posting_attempts: 1 },
      { status: 'captured', tilopay_tpt: '6590905' }
    )
    world.invoiceFails = true

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['invoice'])
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: 'invoice_failed', failure_detail: 'el PAC no responde' })
  })

  // The usual case: the invoice fails on the order's first run, and the sale is
  // posted right after it. The sale's own write clears whatever failure the
  // order carried, and it took the invoice's with it: the order finished
  // looking complete. With no document row either (the provider was never
  // asked), nothing anywhere said its invoice was missing.
  it('keeps "invoice failed" on an order that is sold in the same run', async () => {
    seedServiceOrder({ status: 'captured', ...paidAt }, { status: 'captured', tilopay_tpt: '6590905' })
    world.invoiceFails = true

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(order()).toMatchObject({
      status: 'fulfilled', mindbody_sale_id: 9001, failure_code: 'invoice_failed', failure_detail: 'el PAC no responde',
    })
  })

  it('clears "invoice failed" when the finished order is run again and the invoice goes through', async () => {
    seedServiceOrder(
      {
        status: 'fulfilled', ...paidAt, mindbody_sale_id: 9001, posting_attempts: 1,
        failure_code: 'invoice_failed', failure_detail: 'el PAC no responde',
      },
      { status: 'captured', tilopay_tpt: '6590905' }
    )

    expect(await run()).toEqual({ ok: true })

    // Posted once already: only the invoice is attempted.
    expect(world.calls).toEqual(['invoice'])
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, failure_detail: null })
  })
})

// An invoice that FAILED never holds the sale back: the provider said no, the
// order carries that, and the sale is posted without the invoice's number. A
// database that did not answer inside the invoice step is something else:
// nothing was asked of the provider and nothing is known about the order's
// documents. Counted as a failed invoice, the order was sold and finished
// without one, and nothing runs a finished order again.
describe('runPaidOrderPipeline when the database does not answer inside the invoice step', () => {
  const charged = () => seedServiceOrder(
    { status: 'captured', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z' },
    { status: 'captured', tilopay_tpt: '6590905' }
  )
  /** The run, answered with what it returned or with what it threw. */
  const stopped = () => run().then((outcome) => outcome, (e: unknown) => e)

  it('stops before the sale, with the order as it was', async () => {
    charged()
    world.invoiceUnanswered = true

    const outcome = await stopped()

    expect(world.calls).toEqual(['mindbody:preflight', 'invoice'])
    expect(order()).toMatchObject({ status: 'captured', mindbody_sale_id: null, failure_code: null })
    expect(String(outcome)).toMatch(/could not be read/)
  })

  it('is invoiced and sold by the next run', async () => {
    charged()
    world.invoiceUnanswered = true
    await stopped()
    world.invoiceUnanswered = false

    expect(await run()).toEqual({ ok: true })

    expect(world.calls.filter((c) => c === 'mindbody:sale')).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, failure_code: null })
  })
})

describe('runPaidOrderPipeline and the money on the card', () => {
  const card = () => world.tables.order_payments[0]
  // Booked, and the capture of the hold did not go through.
  const captureFailedOrder = () =>
    seedServiceOrder(
      { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z', failure_code: 'capture_failed' },
      { status: 'failed', tilopay_tpt: '6590905' }
    )

  it('does not post the sale of a booked order while its capture still fails', async () => {
    captureFailedOrder()
    world.tilopayRefuses = true

    const outcome = await run()

    expect(world.calls).toEqual(['tilopay:capture'])
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null, mindbody_sale_id: null })
    expect(card().status).toBe('failed')
    expect(outcome).toEqual({ ok: false, reason: 'capture_failed' })
  })

  it('captures before it posts when a failed capture is run again and now goes through', async () => {
    captureFailedOrder()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(card().status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, mindbody_sale_id: 9001 })
  })

  it('captures the hold of an order that was claimed just before the process died (card row still pending)', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'pending' })

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['book', 'tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(card().status).toBe('captured')
    expect(order().status).toBe('fulfilled')
  })

  // The capture was approved and the order says so (captured_at), but the card
  // row was never saved as captured. Tilopay refuses a second capture.
  it('does not capture again an order that already says it was charged, and finishes it', async () => {
    seedServiceOrder(
      {
        status: 'captured', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
        failure_code: 'posting_failed', posting_attempts: 1,
      },
      { status: 'authorized', tilopay_tpt: '6590905' }
    )
    world.tilopayRefuses = true

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(card().status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, mindbody_sale_id: 9001 })
  })

  it('clears a "capture failed" that a second capture left on an order already charged and posted', async () => {
    seedServiceOrder(
      {
        status: 'posted', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
        mindbody_sale_id: 9001, posting_attempts: 1, failure_code: 'capture_failed', failure_detail: '{"type":"400"}',
      },
      { status: 'failed', tilopay_tpt: '6590905' }
    )
    world.tilopayRefuses = true

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['invoice'])
    expect(card().status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, failure_detail: null })
  })

  it.each(['voided', 'refunded'])('does not book or post an order whose card row is %s', async (status) => {
    seedServiceOrder({ status: 'authorized' }, { status })

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'authorized', booked_at: null, captured_at: null })
    expect(outcome).toEqual({ ok: false, reason: 'not_paid' })
  })

  it('does not issue the gift card of an order whose charge was refunded', async () => {
    seedGiftCardOrder({ status: 'captured', captured_at: '2026-12-02T20:31:00.000Z' }, { status: 'refunded' })

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(world.tables.gc_orders).toEqual([])
    expect(outcome).toEqual({ ok: false, reason: 'not_paid' })
  })

  it('still issues a gift card charged at once, when the process died before the card row was updated', async () => {
    seedGiftCardOrder({ status: 'captured', captured_at: '2026-12-02T20:31:00.000Z' }, { status: 'pending' })

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['invoice', 'giftcard:issue MO-0004AB-G1', 'receipt'])
    expect(order().status).toBe('fulfilled')
  })
})

describe('runPaidOrderPipeline when the time was taken while the customer paid', () => {
  const card = () => world.tables.order_payments[0]
  let alarm: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.stubGlobal('fetch', slotTakenRoute)
    alarm = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => alarm.mockRestore())

  it('releases the hold and cancels the order', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })

    expect(world.calls).toEqual(['book', 'tilopay:void'])
    expect(card().status).toBe('voided')
    expect(order()).toMatchObject({
      status: 'cancelled', failure_code: 'slot_lost_voided', failure_detail: 'Slot no longer available after retries',
    })
    expect(holdNotReleased(listedOrder())).toBe(false)
    expect(alarm).not.toHaveBeenCalled()
  })

  // The admin list already shows such an order as a hold to release (the card
  // row is not `voided`). The order itself has to say why, and the log has to
  // raise it: nobody is looking at the list when it happens.
  it('records what Tilopay answered and raises an alarm when the hold is not released', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })
    world.tilopayRefuses = true

    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })

    expect(world.calls).toEqual(['book', 'tilopay:void'])
    expect(order()).toMatchObject({ status: 'cancelled', failure_code: 'slot_lost_voided' })
    expect(order().failure_detail).toMatch(/Tilopay did not release the hold at the time: \{\}/)
    expect(card().status).toBe('failed')
    expect(holdNotReleased(listedOrder())).toBe(true)
    expect(alarm).toHaveBeenCalledTimes(1)
    expect(alarm.mock.calls[0].join(' ')).toMatch(/^ALARM: .*MO-0004AB/)
  })

  it('releases the hold of an order claimed just before the process died (card row still pending)', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'pending', tilopay_tpt: '6590905' })

    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })

    expect(world.calls).toEqual(['book', 'tilopay:void'])
    expect(card().status).toBe('voided')
    expect(holdNotReleased(listedOrder())).toBe(false)
  })
})

describe('runPaidOrderPipeline when there is no answer from Tilopay to the capture', () => {
  const card = () => world.tables.order_payments[0]
  const authorizedOrder = () =>
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })
  /** The orders the cron would run again, were nothing to touch them from now on. */
  const cronWouldResume = async () =>
    (await stuckOrders(fakeSupabase(world.tables) as never, '2999-01-01T00:00:00.000Z'))
      .filter((o) => o.failure_code !== 'capture_failed')
      .map((o) => o.id)

  it('keeps the booking, notes why, and leaves the order to the cron when Tilopay could not be reached', async () => {
    authorizedOrder()
    world.tilopayUnanswered = 'not_sent'

    expect(await run()).toEqual({ ok: false, reason: 'capture_failed' })

    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(order()).toMatchObject({ status: 'booked', captured_at: null, mindbody_sale_id: null })
    expect(order().failure_detail).toMatch(/could not be reached/)
    // Nothing was asked of Tilopay, so the hold is as it was and asking again
    // is safe. No `capture_failed`: the cron leaves that one to a person.
    expect(card().status).toBe('authorized')
    expect(await cronWouldResume()).toEqual(['o1'])
  })

  it('captures on the next run and clears the note', async () => {
    authorizedOrder()
    world.tilopayUnanswered = 'not_sent'
    await run()
    world.tilopayUnanswered = null
    world.calls = []

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, failure_detail: null })
  })

  it('stops for a person when the capture was sent and no answer came back: Tilopay may have charged', async () => {
    authorizedOrder()
    world.tilopayUnanswered = 'no_answer'

    expect(await run()).toEqual({ ok: false, reason: 'capture_failed' })

    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null, mindbody_sale_id: null })
    expect(order().failure_detail).toMatch(/may have gone through/)
    // Not known to have failed, so the card row is not marked "failed".
    expect(card().status).toBe('authorized')
    expect(await cronWouldResume()).toEqual([])
  })
})

describe('payment recovery, which claims the order before it runs the pipeline', () => {
  it('finishes an unpaid-looking order once Tilopay itself confirms the charge', async () => {
    seedGiftCardOrder({ status: 'totals_verified' }, { status: 'pending' })
    const services: RecoveryServices = {
      consult: async () => ({
        ok: true,
        transactions: [{
          id: '6590904', orderNumber: 'ABCDEFGHI-MO-0004AB', amountCents: 10000, currency: 'USD', code: '1',
          description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
          environment: 'Production', type: 'Payment', date: '2026-12-02 14:31:14', email: 'buyer@example.com',
        }],
      }),
      notify: async () => true,
      sleep: async () => {},
      runPipeline: (orderId) => runPaidOrderPipeline(orderId, 'https://mimosa.example'),
      fulfill: async () => {},
      tenderFor: () => 'Visa/MC Web',
      siteUrl: 'https://mimosa.example',
      now: () => new Date('2026-12-02T20:45:00.000Z'),
    }

    const outcome = await recoverOrderPayment(fakeSupabase(world.tables), 'o1', services)

    expect(outcome).toMatchObject({ result: 'completed', transactionId: '6590904' })
    expect(world.calls).toContain('giftcard:issue MO-0004AB-G1')
    expect(world.tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904' })
    expect(order().status).toBe('fulfilled')
  })
})
