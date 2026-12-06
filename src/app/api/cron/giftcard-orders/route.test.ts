import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, world } from '@/lib/testing/orderPipelineWorld'
import { finishedOrder, issuedCard, seedShop, shopOrder } from '@/lib/testing/giftShopOrder'

// The gift card cron with the real card engine, on a card that is issued and
// mailed and only lacks its sale in Mindbody. Only what leaves the process is
// replaced (database, Mindbody, mail): see lib/testing/orderPipelineWorld.ts.
//
// The cron used to mark a failed sale as waiting ('pending') and then run the
// engine. A run that could not read the order stopped there, and the order
// stayed waiting: no pass of the cron looks at a finished order that is
// waiting, so the card was never sold in Mindbody.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

import { GET as giftCardCron } from './route'
import { fulfillOrder } from '@/lib/giftshop/fulfillment'

/** The cron runs; answers its own summary. */
const runCron = async () => {
  const res = await giftCardCron(new NextRequest('https://mimosa.example/api/cron/giftcard-orders', {
    headers: { authorization: 'Bearer the-cron-secret' },
  }))
  return res.json()
}

const order = () => world.tables.gc_orders[0]
const THE_SALE = { serial: 'MO000042', locationId: 2 }

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  vi.stubEnv('CRON_SECRET', 'the-cron-secret')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the gift card cron, on a card whose Mindbody sale failed', () => {
  const seedFailedSale = () =>
    seedShop(
      finishedOrder({
        mindbody_status: 'failed',
        mindbody_error: 'Mindbody API error: 500 - Internal Server Error',
        mindbody_attempts: 1,
        mindbody_registered_at: null,
      }),
      [issuedCard()]
    )

  it('posts the sale on its next run', async () => {
    seedFailedSale()

    const summary = await runCron()

    expect(world.giftCardSaleBranches).toEqual([THE_SALE])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_error: null })
    expect(summary).toMatchObject({ mindbodyRetried: 1 })
  })

  describe('when a run cannot read the order', () => {
    // The engine reads its order as one row; the cron's own lists are answered.
    const runWithTheOrderUnreadable = async () => {
      world.rowReadsAnswered = { gc_orders: [false] }
      return runCron()
    }

    it('posts nothing in that run, and leaves the sale as failed', async () => {
      seedFailedSale()

      const summary = await runWithTheOrderUnreadable()

      expect(world.giftCardSaleBranches).toEqual([])
      expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 1 })
      expect(summary).toMatchObject({ mindbodyRetried: 0 })
    })

    it('posts the sale on the run after it, once', async () => {
      seedFailedSale()
      await runWithTheOrderUnreadable()

      const summary = await runCron()

      expect(world.giftCardSaleBranches).toEqual([THE_SALE])
      expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_error: null })
      expect(summary).toMatchObject({ mindbodyRetried: 1 })
    })
  })

  it('stops after five attempts', async () => {
    seedFailedSale()
    order().mindbody_attempts = 5

    await runCron()

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 5 })
  })
})

// A run that stopped while it was posting the sale (the function was killed, or
// the sale's outcome could not be written) leaves the order waiting. Mindbody
// may or may not have the sale, and posting again would sell the card twice.
describe('the gift card cron, on a finished order whose sale was being posted when its run stopped', () => {
  const seedInterruptedSale = () =>
    seedShop(
      finishedOrder({ mindbody_status: 'pending', mindbody_attempts: 1, mindbody_registered_at: null }),
      [issuedCard()]
    )

  it('does not post the sale again', async () => {
    seedInterruptedSale()

    await runCron()
    await runCron()

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'pending', mindbody_attempts: 1 })
  })

  it('says so in its summary and in the log, with the order number', async () => {
    seedInterruptedSale()

    const summary = await runCron()

    expect(summary).toMatchObject({ saleOutcomeUnknown: 1 })
    expect(errors.mock.calls.map((call: unknown[]) => String(call[0])).join('\n')).toContain('GC261204-A1B2C3')
  })

  it('reports nothing for an order that is sold', async () => {
    seedShop(finishedOrder(), [issuedCard()])

    const summary = await runCron()

    expect(summary).toMatchObject({ saleOutcomeUnknown: 0 })
  })
})

// The buyer's own run (from the payment page) issued and sold the card, and then
// could not read the order to send its emails. It used to finish the order
// anyway, and no pass of the cron sends the emails of a finished order that is
// not scheduled: the gift and the receipt never went out.
describe('the gift card cron, on a paid order whose first run could not read the order for its emails', () => {
  const firstRunCannotReadTheOrderForItsEmails = async () => {
    seedShop(shopOrder())
    // The engine reads its order twice: at the start, and for the emails.
    world.rowReadsAnswered = { gc_orders: [true, false] }
    await fulfillOrder('gc1').catch(() => {})
  }
  const emails = () => world.emails.map((e) => `${e.kind} to ${e.to}`)

  it('sends the gift, the receipt and the staff notice, and finishes the order', async () => {
    await firstRunCannotReadTheOrderForItsEmails()
    expect(world.emails).toEqual([])

    const summary = await runCron()

    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'registered' })
    expect(summary).toMatchObject({ refulfilled: 1 })
  })

  it('sends them once and posts no second sale, however often it runs', async () => {
    await firstRunCannotReadTheOrderForItsEmails()

    await runCron()
    await runCron()

    expect(world.emails).toHaveLength(3)
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(world.tables.gift_cards).toHaveLength(1)
  })
})

// The cron posts the sale of a paid order that is still waiting for it. So a
// run that asked Mindbody for the sale and could not write the outcome on the
// order must not leave that order paid, whatever fails after: Mindbody may have
// the sale already, and the next run would sell the same card a second time.
describe('the gift card cron, on a paid order whose sale was posted but not recorded, and whose emails then failed', () => {
  // The run's writes to its order: the card's id, then the outcome of the sale.
  const theSaleCannotBeRecorded = () => {
    world.writesTaken = { gc_orders: [true, false] }
  }
  const firstRun = () => fulfillOrder('gc1').catch((e: Error) => e.message)

  it('does not post the sale again when the order could not be read for its emails', async () => {
    seedShop(shopOrder())
    theSaleCannotBeRecorded()
    world.rowReadsAnswered = { gc_orders: [true, false] }
    await firstRun()
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])

    await runCron()
    await runCron()

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
  })

  it('does not post the sale again when the shop settings could not be read for the receipt', async () => {
    // The order names its branch, so the run reads the settings twice: to make the card, and for the receipt.
    seedShop(shopOrder({ mindbody_location_id: 3 }))
    theSaleCannotBeRecorded()
    world.rowReadsAnswered = { gc_shop_settings: [true, false] }
    await firstRun()
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 3 }])

    await runCron()
    await runCron()

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 3 }])
  })

  // The bonus card is settled between the sale and the emails, and a run that
  // cannot settle it stops there too.
  it('does not post the sale again when the bonus rules could not be read', async () => {
    seedShop(shopOrder())
    theSaleCannotBeRecorded()
    world.failedReads = ['bonus_rules']
    await firstRun()
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])

    const summary = await runCron()
    await runCron()

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(summary).toMatchObject({ saleOutcomeUnknown: 1, refulfilled: 0 })
  })

  it('reports the order as one whose sale has an unknown outcome, and the first run says its emails did not go', async () => {
    seedShop(shopOrder())
    theSaleCannotBeRecorded()
    world.rowReadsAnswered = { gc_orders: [true, false] }

    expect(await firstRun()).toContain('emails were not sent')
    const summary = await runCron()

    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'pending' })
    expect(summary).toMatchObject({ saleOutcomeUnknown: 1, refulfilled: 0 })
    expect(errors.mock.calls.map((call: unknown[]) => String(call[0])).join('\n')).toContain('GC261204-A1B2C3')
  })
})
