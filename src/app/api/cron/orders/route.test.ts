import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { bookRoute, resetWorld, seedCardPurchase, world } from '@/lib/testing/orderPipelineWorld'

// The orders cron beside a purchase that is being issued: the real checkout
// callback, pipeline, gift card engine, receipt and cron, with only what leaves
// the process replaced (lib/testing/orderPipelineWorld.ts).
//
// Seen 2026-12-03 on a purchase of three cards (MO-000401): the cron ran on the
// ten-minute mark, four seconds after the payment, and sent the receipt and
// the staff notice while the third card was still being sold.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

// Mindbody, with one moment a test can step into: while a card is being sold.
const during = vi.hoisted(() => ({ cardSale: null as null | (() => Promise<void>) }))
vi.mock('@/lib/booking/mindbody', async () => {
  const { mindbodyModule } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...mindbodyModule,
    purchaseGiftCard: async (sale: Parameters<typeof mindbodyModule.purchaseGiftCard>[0]) => {
      await during.cardSale?.()
      return mindbodyModule.purchaseGiftCard(sale)
    },
  }
})

// The mail service, which a test can make refuse the buyer's receipt.
const mail = vi.hoisted(() => ({ refusesReceipts: false }))
vi.mock('@/lib/email/resend', async () => {
  const { emailModule } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...emailModule,
    sendEmail: async (message: Parameters<typeof emailModule.sendEmail>[0]) =>
      mail.refusesReceipts && message.kind === 'purchase'
        ? { ok: false, error: 'the mail service is down' }
        : emailModule.sendEmail(message),
  }
})

// `after` only runs inside a request Next is serving. Here it keeps the work,
// so a test decides when the cards are issued.
const afterTasks = vi.hoisted(() => [] as Array<() => unknown>)
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    afterTasks.push(task)
  },
}))

import { GET as checkoutCallback } from '@/app/api/checkout/callback/route'
import { fulfillOrder } from '@/lib/giftshop/fulfillment'
import { GET as ordersCron } from './route'

/** Tilopay sends the buyer back approved. */
const comeBack = async () => {
  const url = new URL('https://mimosa.example/api/checkout/callback')
  const redirect = {
    order: 'MO-0004AB', code: '1', tpt: '6590904', auth: '123456', brand: 'Visa', 'last-digits': '4242',
    OrderHash: 'signed-by-tilopay',
  }
  for (const [name, value] of Object.entries(redirect)) url.searchParams.set(name, value)
  await checkoutCallback(new NextRequest(url))
}
/** What the callback left for after its response: issuing the cards and mailing. */
const afterTheResponse = async () => {
  for (const task of afterTasks.splice(0)) await task()
}
/** The cron runs; answers its own summary and the emails that went out while it ran. */
const runCron = async () => {
  const before = world.emails.length
  const res = await ordersCron(new NextRequest('https://mimosa.example/api/cron/orders', {
    headers: { authorization: 'Bearer the-cron-secret' },
  }))
  return { summary: await res.json(), sent: sentSince(before) }
}
const sentSince = (count: number) => world.emails.slice(count).map((e) => `${e.kind} to ${e.to}`)
/** Moves the clock on; the cron runs every ten minutes. */
const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + ms)
}

let log: ReturnType<typeof vi.spyOn>
let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  afterTasks.length = 0
  during.cardSale = null
  mail.refusesReceipts = false
  vi.stubEnv('CRON_SECRET', 'the-cron-secret')
  vi.stubGlobal('fetch', bookRoute)
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  log.mockRestore()
  errors.mockRestore()
})

describe('the orders cron, running while the second of two gift cards is being sold', () => {
  /** Buys two cards; the cron runs in the middle of the second card's sale. */
  const buyWithTheCronInTheMiddle = async () => {
    seedCardPurchase(2)
    await comeBack()
    let sales = 0
    let cron: Awaited<ReturnType<typeof runCron>> | null = null
    during.cardSale = async () => {
      if (++sales === 2) cron = await runCron()
    }
    await afterTheResponse()
    return cron!
  }

  it('sends nothing: the run issuing the cards sends the receipt when the last one is done', async () => {
    const cron = await buyWithTheCronInTheMiddle()

    expect(cron.sent).toEqual([])
    expect(cron.summary).toMatchObject({ receiptsSent: 0, resumed: 0 })
  })

  it('leaves the purchase with one receipt and one staff notice, after both gift emails', async () => {
    await buyWithTheCronInTheMiddle()

    expect(sentSince(0)).toEqual([
      'gift to luis@example.com',
      'gift to luis@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
  })
})

// What the retry is for. The cards are issued and mailed; only the receipt
// (and the staff notice that follows it) is missing.
describe('the orders cron, after a purchase whose receipt the mail service refused', () => {
  const buyWithTheReceiptRefused = async () => {
    seedCardPurchase(2)
    mail.refusesReceipts = true
    await comeBack()
    await afterTheResponse()
    mail.refusesReceipts = false
  }
  it('sends the receipt and the staff notice ten minutes later', async () => {
    await buyWithTheReceiptRefused()
    expect(sentSince(0)).toEqual(['gift to luis@example.com', 'gift to luis@example.com'])
    later(10 * 60 * 1000)

    const cron = await runCron()

    expect(cron.sent).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(cron.summary).toMatchObject({ receiptsSent: 1 })
  })

  it('sends them once: the next run finds nothing to do', async () => {
    await buyWithTheReceiptRefused()
    later(10 * 60 * 1000)
    await runCron()
    later(10 * 60 * 1000)

    const cron = await runCron()

    expect(cron.sent).toEqual([])
    expect(cron.summary).toMatchObject({ receiptsSent: 0 })
  })

  it('waits when the cards were finished a minute ago: whatever issued them may still be at work', async () => {
    await buyWithTheReceiptRefused()
    later(60 * 1000)

    const cron = await runCron()

    expect(cron.sent).toEqual([])
    expect(cron.summary).toMatchObject({ receiptsSent: 0 })
  })
})

// A card that earns a bonus card is not finished until that bonus card is
// settled: while the bonus rules cannot be read its run stops before its
// emails, and the card stays paid, with its number. The purchase receipt is
// the only place the buyer is told about the bonus card of a card bought
// through the bag, and it goes once. It used to wait only for every card to
// have a number: the cron's receipt retry then sent it on the strength of the
// other, finished card, and the held card's bonus card, issued later, was
// never mentioned to anyone.
describe('the orders cron, while one card of a purchase still waits for its bonus card', () => {
  const bonusCards = () => world.tables.bonus_cards ?? []
  const theBonusRulesCannotBeReadOnce = () => {
    world.failedReads = ['bonus_rules']
  }
  /** Two $100 cards, each earning a $25 bonus card. The run of the first card cannot read the rules. */
  const buyWithTheFirstCardHeld = async () => {
    seedCardPurchase(2)
    world.tables.bonus_rules = [{
      id: 'rule1', name: 'Compra $100+ → Bonus $25', is_active: true, min_total_cents: 10000,
      bonus_cents: 2500, validity_days: 90, starts_at: null, ends_at: null,
    }]
    theBonusRulesCannotBeReadOnce()
    await comeBack()
    await afterTheResponse()
  }
  const TEN_MINUTES = 10 * 60 * 1000

  it('sends no receipt on the strength of the card that is finished', async () => {
    await buyWithTheFirstCardHeld()
    expect(world.tables.gc_orders.map((c) => [c.order_number, c.status, !!c.gift_card_id, !!c.bonus_card_id])).toEqual([
      ['MO-0004AB-G1', 'paid', true, false],
      ['MO-0004AB-G2', 'fulfilled', true, true],
    ])
    expect(sentSince(0)).toEqual(['gift to luis@example.com'])
    later(TEN_MINUTES)
    // Still not answered when the cron runs the purchase again.
    theBonusRulesCannotBeReadOnce()

    const cron = await runCron()

    expect(cron.summary).toMatchObject({ resumed: 1, receiptsSent: 0 })
    expect(cron.sent).toEqual([])
    expect(world.tables.gc_orders.map((c) => c.receipt_sent_at)).toEqual([null, null])
  })

  it('sends one receipt when the held card is finished, and it names both bonus cards', async () => {
    await buyWithTheFirstCardHeld()
    later(TEN_MINUTES)
    theBonusRulesCannotBeReadOnce()
    await runCron()
    later(TEN_MINUTES)

    const cron = await runCron()

    expect(cron.sent).toEqual([
      'gift to luis@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
    expect(bonusCards()).toHaveLength(2)
    const receipts = world.emails.filter((e) => e.kind === 'purchase' && e.to === 'ana@example.com')
    expect(receipts).toHaveLength(1)
    for (const bonus of bonusCards()) expect(receipts[0].html).toContain(`bonus card de $25 (${bonus.serial})`)
  })
})

// The receipt waits for a card that still says paid, and so for one whose last
// write ("finished") was lost: everything was done for it, the purchase is
// closed, and nothing in the orders cron runs the card again. That wait ends by
// itself all the same: the gift card cron runs every paid card again, and the
// receipt retry here sends the receipt once the card is finished.
describe('the orders cron, after a purchase whose card could not be marked as finished', () => {
  it('sends the receipt once the gift card cron has finished the card, and nothing twice', async () => {
    seedCardPurchase(1)
    // The purchase's writes to its card's order: the row, the card, the sale, the gift email's stamp, "finished".
    world.writesTaken = { gc_orders: [true, true, true, true, false] }
    await comeBack()
    await afterTheResponse()
    const card = world.tables.gc_orders[0]
    expect(card).toMatchObject({ status: 'paid', mindbody_status: 'registered' })
    expect(card.email_sent_at).toBeTruthy()
    expect(world.tables.orders[0].status).toBe('fulfilled')
    expect(sentSince(0)).toEqual(['gift to luis@example.com'])

    later(10 * 60 * 1000)
    // What the gift card cron does with a card that is paid and not finished.
    await fulfillOrder(card.id as string)
    later(10 * 60 * 1000)
    const cron = await runCron()

    expect(cron.sent).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(cron.summary).toMatchObject({ receiptsSent: 1 })
    expect(sentSince(0)).toEqual([
      'gift to luis@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
    expect(world.giftCardSales).toHaveLength(1)
  })
})

// The receipt is built from the order, its items and its payments, and it goes
// once. Payments the database did not answer for used to pass for "no
// payments": the receipt went out with no payment on it.
describe('the orders cron, sending a receipt for a purchase whose payments the database does not answer for', () => {
  const buyWithTheReceiptRefused = async () => {
    seedCardPurchase(2)
    mail.refusesReceipts = true
    await comeBack()
    await afterTheResponse()
    mail.refusesReceipts = false
  }
  const TEN_MINUTES = 10 * 60 * 1000

  it('sends nothing on that run, and says why in the log', async () => {
    await buyWithTheReceiptRefused()
    later(TEN_MINUTES)
    world.failedReads = ['order_payments']

    const cron = await runCron()

    expect(cron.sent).toEqual([])
    expect(cron.summary).toMatchObject({ receiptsSent: 0 })
    expect(errors.mock.calls.map((line: unknown[]) => line.join(' ')).join('\n'))
      .toMatch(/receipt retry failed for MO-0004AB .*could not be read/)
  })

  it('sends the receipt on the next run, with the payment on it', async () => {
    await buyWithTheReceiptRefused()
    later(TEN_MINUTES)
    world.failedReads = ['order_payments']
    await runCron()
    later(TEN_MINUTES)

    const cron = await runCron()

    expect(cron.sent).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    const receipts = world.emails.filter((e) => e.kind === 'purchase' && e.to === 'ana@example.com')
    expect(receipts).toHaveLength(1)
    expect(receipts[0].html).toContain('4242')
    expect(receipts[0].html).toContain('6590904')
  })
})
