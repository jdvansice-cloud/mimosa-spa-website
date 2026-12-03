import { describe, it, expect } from 'vitest'
import { purchasesOwedAReceipt, stuckOrders } from './stuckOrders'
import { fakeSupabase, type FakeRow } from '@/lib/testing/fakeSupabase'

// Nothing has touched these orders for ten minutes; the cron asks for the ones
// that have been quiet for three.
const QUIET_SINCE = '2026-12-02T20:42:00.000Z'
const TEN_MINUTES_AGO = '2026-12-02T20:35:00.000Z'

let n = 0
const order = (over: FakeRow): FakeRow => ({
  id: `o${++n}`, status: 'captured', failure_code: null, posting_attempts: 0, fulfilled_at: null,
  mindbody_sale_id: null, created_at: TEN_MINUTES_AGO, updated_at: TEN_MINUTES_AGO, ...over,
})
const picked = async (...orders: FakeRow[]) =>
  (await stuckOrders(fakeSupabase({ orders }), QUIET_SINCE)).map((o) => o.status)

describe('stuckOrders: the paid orders the cron runs again', () => {
  it.each(['authorized', 'booked', 'captured'])('picks an order left at %s', async (status) => {
    expect(await picked(order({ status }))).toEqual([status])
  })

  it('picks a posted order whose gift cards were not issued', async () => {
    expect(await picked(order({ status: 'posted', failure_code: 'posting_failed', mindbody_sale_id: 9001 }))).toEqual(['posted'])
  })

  // The invoice step moves the order to `invoiced` before the sale is posted,
  // and the invoicing cron does the same to a captured or posted order.
  it('picks an invoiced order whose sale could not be posted to Mindbody', async () => {
    expect(await picked(order({ status: 'invoiced', failure_code: 'posting_failed', posting_attempts: 1 }))).toEqual(['invoiced'])
  })

  it('picks an invoiced order whose sale was never posted, even with no failure recorded (the run died)', async () => {
    expect(await picked(order({ status: 'invoiced', posting_attempts: 1 }))).toEqual(['invoiced'])
  })

  it('picks an invoiced order whose sale is in Mindbody and whose gift cards were not issued', async () => {
    expect(await picked(order({ status: 'invoiced', failure_code: 'posting_failed', mindbody_sale_id: 9001 }))).toEqual(['invoiced'])
  })

  // The run died after the sale was posted: nothing recorded a failure, and
  // the gift cards (or the final "fulfilled") are still missing.
  it.each(['posted', 'invoiced'])(
    'picks a %s order with its sale in Mindbody that was never finished, even with no failure recorded',
    async (status) => {
      expect(await picked(order({ status, mindbody_sale_id: 9001 }))).toEqual([status])
    }
  )

  // Posted, yet without a sale number: running it again could post the sale a
  // second time, so it is left for a person ("Reintentar" in the admin list).
  it('leaves alone a posted order with no sale number and no failure recorded', async () => {
    expect(await picked(order({ status: 'posted' }))).toEqual([])
  })

  it('leaves alone a finished order, whatever it still carries', async () => {
    expect(await picked(
      order({ status: 'fulfilled', fulfilled_at: TEN_MINUTES_AGO, mindbody_sale_id: 9001 }),
      order({ status: 'fulfilled', fulfilled_at: TEN_MINUTES_AGO, mindbody_sale_id: 9001, failure_code: 'invoice_failed' })
    )).toEqual([])
  })

  it.each(['draft', 'totals_verified', 'fulfilled', 'expired', 'cancelled', 'refunded'])(
    'leaves alone an order at %s, whatever its failure',
    async (status) => {
      expect(await picked(order({ status, failure_code: 'posting_failed' }))).toEqual([])
    }
  )

  it('leaves alone an order something touched in the last three minutes', async () => {
    expect(await picked(order({ status: 'captured', updated_at: '2026-12-02T20:44:00.000Z' }))).toEqual([])
  })

  it('returns the oldest first, and what the cron needs to decide', async () => {
    const orders = [
      order({ id: 'newer', created_at: '2026-12-02T20:30:00.000Z' }),
      order({ id: 'older', created_at: '2026-12-02T20:10:00.000Z', failure_code: 'capture_failed', status: 'booked' }),
    ]
    const found = await stuckOrders(fakeSupabase({ orders }), QUIET_SINCE)
    expect(found.map((o) => o.id)).toEqual(['older', 'newer'])
    expect(found[0]).toMatchObject({ status: 'booked', failure_code: 'capture_failed', posting_attempts: 0 })
  })
})

// The cron also sends the receipt of a purchase when it did not go out (the
// mail service was down). It is 20:45: the cron asks for cards finished before
// 20:42, of purchases made since the day before.
const A_DAY_BEFORE = '2026-12-01T20:45:00.000Z'
const card = (over: FakeRow): FakeRow => ({
  id: `c${++n}`, order_number: 'MO-0004AB-G1', status: 'fulfilled', receipt_sent_at: null,
  created_at: TEN_MINUTES_AGO, fulfilled_at: TEN_MINUTES_AGO, ...over,
})
const owed = (...gc_orders: FakeRow[]) =>
  purchasesOwedAReceipt(fakeSupabase({ gc_orders }), QUIET_SINCE, A_DAY_BEFORE)

describe('purchasesOwedAReceipt: the purchases the cron sends the receipt of', () => {
  it('lists a purchase whose cards were finished ten minutes ago and whose receipt never went out, once', async () => {
    expect(await owed(card({ order_number: 'MO-0004AB-G1' }), card({ order_number: 'MO-0004AB-G2' }))).toEqual(['MO-0004AB'])
  })

  // Seen 2026-12-03 (MO-000401, three cards): the cron sent the receipt while
  // the third card was being sold. The run issuing the cards sends the receipt
  // itself once the last one is done; two senders are how a buyer gets two.
  it('leaves alone a purchase whose first card was finished seconds ago: the others are still being issued', async () => {
    expect(await owed(
      card({ order_number: 'MO-0004AB-G1', fulfilled_at: '2026-12-02T20:44:55.000Z' }),
      card({ order_number: 'MO-0004AB-G2', status: 'paid', fulfilled_at: null, created_at: '2026-12-02T20:44:56.000Z' })
    )).toEqual([])
  })

  it('leaves alone a purchase whose receipt went out', async () => {
    expect(await owed(card({ receipt_sent_at: TEN_MINUTES_AGO }))).toEqual([])
  })

  it('leaves alone a card that was not bought in a bag purchase: its receipt is not this one', async () => {
    expect(await owed(card({ order_number: 'GC-0004AB' }))).toEqual([])
  })

  it('leaves alone a purchase from before the day the cron looks back', async () => {
    expect(await owed(card({ created_at: '2026-11-30T10:00:00.000Z', fulfilled_at: '2026-11-30T10:00:05.000Z' }))).toEqual([])
  })
})
