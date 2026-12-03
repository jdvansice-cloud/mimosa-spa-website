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
  const later = (ms: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + ms)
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
