import { describe, it, expect } from 'vitest'
import { stuckOrders } from './stuckOrders'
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
