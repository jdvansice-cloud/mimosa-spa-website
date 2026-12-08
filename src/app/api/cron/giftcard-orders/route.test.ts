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

import { GET as giftCardCron, maxDuration } from './route'
import { fulfillOrder } from '@/lib/giftshop/fulfillment'
import { notifyWhatsappFailure } from '@/lib/giftshop/whatsappDelivery'
import { giftshopAdminClient } from '@/lib/giftshop/data'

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

// Gift cards delivered by WhatsApp. The cron sends the ones that are waiting
// (once each), and asks WATI what became of the ones it sent: a message WATI
// reports as failed is not silent, the order keeps the reason and the buyer is
// told once by email.
describe('the gift card cron, on cards delivered by WhatsApp', () => {
  const PHONE = '50766123456'
  const NOTICE = 'No pudimos entregar tu Gift Card por WhatsApp'
  const notices = () => world.emails.filter((mail) => mail.subject === NOTICE)
  const toTheSpa = () => world.emails.filter((mail) => mail.to === 'ventas@mimosa.example').map((mail) => mail.subject)
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const whatsappOrder = (over: Record<string, unknown> = {}) =>
    finishedOrder({ delivery_email: false, recipient_email: null, delivery_whatsapp: true, recipient_phone: PHONE, ...over })
  const seedWhatsapp = (over: Record<string, unknown> = {}) => {
    seedShop(whatsappOrder(over), [issuedCard()])
    world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    world.watiConfigured = true
  }
  /** What WATI holds for a gift message, `seconds` after the order was marked as sent `minutes` ago. */
  const giftMessage = (statusString: string, minutes: number, over: Record<string, unknown> = {}) => ({
    eventType: 'broadcastMessage',
    eventDescription: 'Broadcast message with using "giftcard_entrega_b" template was received 07|12|2026',
    statusString,
    created: new Date(Date.now() - minutes * 60_000 + 2000).toISOString(),
    ...over,
  })

  // The clock stands at 18:35 UTC: not the first run of an hour.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T18:35:00.000Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  describe('a card that is waiting for its message', () => {
    it('is sent once the delivery is on, and not asked about in the same run', async () => {
      seedWhatsapp()

      const summary = await runCron()

      expect(world.whatsapps.map((w) => w.phone)).toEqual([PHONE])
      expect(order().whatsapp_sent_at).not.toBeNull()
      expect(summary).toMatchObject({ whatsappSent: 1, whatsappDelivered: 0, whatsappFailed: 0 })
      expect(world.watiMessageLookups).toEqual([])
    })

    it('is sent once, however many runs follow', async () => {
      seedWhatsapp()

      await runCron()
      await runCron()

      expect(world.whatsapps).toHaveLength(1)
    })

    // WATI's word on the number when it takes a message is not what becomes
    // of the message (see whatsappSendFailure): the order stays "sent", the
    // buyer hears nothing, and the check below reads what WATI holds later.
    it('is delivered, with no word to the buyer, when WATI doubted the number and the message arrived', async () => {
      seedWhatsapp()
      world.watiDoubtsNumber = true
      const first = await runCron()
      const sentAt = order().whatsapp_sent_at as string
      expect(first).toMatchObject({ whatsappSent: 1, whatsappFailed: 0, whatsappNotices: 0 })
      expect(order().whatsapp_error).toBeNull()
      expect(world.emails).toEqual([])

      vi.setSystemTime(new Date(Date.now() + 5 * 60_000))
      world.watiMessages[PHONE] = [giftMessage('DELIVERED', 5)]
      const second = await runCron()

      expect(order()).toMatchObject({ whatsapp_sent_at: sentAt, whatsapp_error: null })
      expect(order().whatsapp_delivered_at).not.toBeNull()
      expect(second).toMatchObject({ whatsappDelivered: 1, whatsappFailed: 0, whatsappNotices: 0 })
      expect(world.emails).toEqual([])
    })

    it('is told to the buyer as failed, with WATI\'s reason, when WATI doubted the number and the message failed', async () => {
      seedWhatsapp()
      world.watiDoubtsNumber = true
      await runCron()

      vi.setSystemTime(new Date(Date.now() + 5 * 60_000))
      world.watiMessages[PHONE] = [giftMessage('FAILED', 5, { failedDetail: 'Message undeliverable' })]
      const second = await runCron()

      expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Message undeliverable' })
      expect(second).toMatchObject({ whatsappFailed: 1, whatsappNotices: 1 })
      expect(notices().map((mail) => mail.to)).toEqual(['ana@example.com'])
    })

    it('is not sent, and WATI is not asked anything, while the delivery is off', async () => {
      seedWhatsapp({ whatsapp_sent_at: null })
      world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = false
      world.tables.gc_orders.push({ ...whatsappOrder({ whatsapp_sent_at: minutesAgo(5) }), id: 'gc2', order_number: 'GC261204-SENT00' })

      const summary = await runCron()

      expect(world.whatsapps).toEqual([])
      expect(world.watiMessageLookups).toEqual([])
      expect(summary).toMatchObject({ whatsappSent: 0 })
    })

    it('is not tried again by itself after an attempt that failed', async () => {
      seedWhatsapp({ whatsapp_error: 'Template not found', whatsapp_failure_notified_at: minutesAgo(30) })

      await runCron()

      expect(world.whatsapps).toEqual([])
      expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Template not found' })
    })

    it('waits for the day the buyer chose', async () => {
      seedWhatsapp({ email_sent_at: null, scheduled_send_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString() })

      await runCron()

      expect(world.whatsapps).toEqual([])
      expect(order().whatsapp_sent_at).toBeNull()
    })
  })

  describe('a card whose message was sent', () => {
    it('is marked as delivered when WATI says the message reached the phone, and is not asked about again', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('DELIVERED', 5)]

      const summary = await runCron()
      await runCron()

      expect(order().whatsapp_delivered_at).not.toBeNull()
      expect(order()).toMatchObject({ whatsapp_error: null })
      expect(summary).toMatchObject({ whatsappDelivered: 1, whatsappFailed: 0, whatsappNotices: 0 })
      expect(world.watiMessageLookups).toEqual([PHONE])
      expect(world.emails).toEqual([])
    })

    it('keeps the reason and tells the buyer when WATI says the message failed', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('FAILED', 5, { failedDetail: 'Message undeliverable' })]

      const summary = await runCron()

      expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Message undeliverable', whatsapp_delivered_at: null })
      expect(order().whatsapp_failure_notified_at).not.toBeNull()
      expect(notices().map((mail) => mail.to)).toEqual(['ana@example.com'])
      expect(summary).toMatchObject({ whatsappFailed: 1, whatsappNotices: 1, whatsappDelivered: 0 })
      // The number is the reason: nothing for the spa to look at.
      expect(toTheSpa()).toEqual([])
    })

    // Any other reason may be the spa's own (Meta paused the template): the
    // gifts after this one would fail the same way.
    it('tells the spa too when WATI gives a reason that is not the number', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('FAILED', 5, { failedDetail: 'Template paused' })]

      await runCron()

      expect(notices()).toHaveLength(1)
      expect(toTheSpa()).toEqual(['WhatsApp de Gift Card no enviado (GC261204-A1B2C3): revisar WATI'])
    })

    // Staff can press "Reenviar" while the check is asking WATI about the
    // send that went before. What WATI says of the old send is not written
    // on the new one.
    it('does not mark a new send as failed, or tell the buyer, for the failure of the send before it', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('FAILED', 5, { failedDetail: 'Message undeliverable' })]
      const resentAt = new Date(Date.now() - 1000).toISOString()
      world.whileAskingWati = () => { order().whatsapp_sent_at = resentAt }

      await runCron()

      expect(order()).toMatchObject({ whatsapp_sent_at: resentAt, whatsapp_error: null })
      expect(notices()).toEqual([])
    })

    it('does not mark a new send as delivered for the arrival of the send before it', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('DELIVERED', 5)]
      const resentAt = new Date(Date.now() - 1000).toISOString()
      world.whileAskingWati = () => { order().whatsapp_sent_at = resentAt }

      await runCron()

      expect(order()).toMatchObject({ whatsapp_sent_at: resentAt, whatsapp_delivered_at: null })
    })

    // Each question to WATI may take ten seconds. When WATI is not answering,
    // the check stops asking after a minute, so the passes after it still run.
    it('stops asking after a minute when WATI is slow to answer', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      for (let n = 2; n <= 9; n++) {
        world.tables.gc_orders.push({
          ...whatsappOrder({ whatsapp_sent_at: minutesAgo(5), recipient_phone: `5076612345${n}` }),
          id: `gc${n}`, order_number: `GC261204-SLOW0${n}`,
        })
      }
      world.watiMessagesUnanswered = true
      world.whileAskingWati = () => { vi.setSystemTime(Date.now() + 10_000) }

      const summary = await runCron()

      expect(world.watiMessageLookups).toHaveLength(7)
      expect(summary).toMatchObject({ ok: true })
    })

    it('does not send the message again, or a second notice, on the runs after a failure', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('FAILED', 5, { failedDetail: 'Message undeliverable' })]

      await runCron()
      const summary = await runCron()

      expect(world.whatsapps).toEqual([])
      expect(notices()).toHaveLength(1)
      expect(summary).toMatchObject({ whatsappSent: 0, whatsappFailed: 0, whatsappNotices: 0 })
    })

    it('keeps waiting for a message that is on its way', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [giftMessage('SENT', 5)]

      await runCron()

      expect(order()).toMatchObject({ whatsapp_delivered_at: null, whatsapp_error: null })
      expect(order().whatsapp_sent_at).not.toBeNull()
      expect(world.emails).toEqual([])
    })

    // A recipient who writes with the spa a lot: the gift message is not among
    // the messages WATI answers. The order stays as sent.
    it('changes nothing when the message is not among those WATI answers', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessages[PHONE] = [
        { eventType: 'message', text: 'Hola, quiero reservar', created: minutesAgo(1) },
        giftMessage('FAILED', 600, { failedDetail: 'Message undeliverable' }),
      ]

      await runCron()

      expect(order()).toMatchObject({ whatsapp_delivered_at: null, whatsapp_error: null })
      expect(order().whatsapp_sent_at).not.toBeNull()
      expect(world.emails).toEqual([])
    })

    it('changes nothing when WATI does not answer', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(5) })
      world.watiMessagesUnanswered = true

      const summary = await runCron()

      expect(order()).toMatchObject({ whatsapp_delivered_at: null, whatsapp_error: null })
      expect(order().whatsapp_sent_at).not.toBeNull()
      expect(world.emails).toEqual([])
      expect(summary).toMatchObject({ ok: true, whatsappDelivered: 0, whatsappFailed: 0 })
    })

    it('is not asked about once it is two days old', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(49 * 60) })

      await runCron()

      expect(world.watiMessageLookups).toEqual([])
    })

    it('is asked about once an hour, not on every run, after its first hour', async () => {
      seedWhatsapp({ whatsapp_sent_at: minutesAgo(120) })
      world.watiMessages[PHONE] = [giftMessage('SENT', 120)]

      await runCron() // 18:35
      expect(world.watiMessageLookups).toEqual([])

      vi.setSystemTime(new Date('2026-12-07T19:05:00.000Z'))
      await runCron()
      expect(world.watiMessageLookups).toEqual([PHONE])
    })
  })

  // Two cards for the same person from one purchase, sent minutes apart: each
  // order reads its own message.
  it('reads, for two cards sent to the same phone, each card\'s own message', async () => {
    seedWhatsapp({ whatsapp_sent_at: minutesAgo(9) })
    world.tables.gc_orders.push({
      ...whatsappOrder({ whatsapp_sent_at: minutesAgo(3) }), id: 'gc2', order_number: 'GC261204-SECOND', gift_card_id: 'card2',
    })
    world.tables.gift_cards.push({ ...issuedCard(), id: 'card2', serial: 'MO000043', view_token: 'tok-card2' })
    world.watiMessages[PHONE] = [
      giftMessage('DELIVERED', 3),
      giftMessage('FAILED', 9, { failedDetail: 'Message undeliverable' }),
    ]

    const summary = await runCron()

    const [first, second] = world.tables.gc_orders
    expect(first).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Message undeliverable' })
    expect(second).toMatchObject({ whatsapp_error: null })
    expect(second.whatsapp_delivered_at).not.toBeNull()
    expect(notices()).toHaveLength(1)
    expect(notices()[0].html).toContain('https://mimosa.example/gift/tok-card1')
    expect(summary).toMatchObject({ whatsappDelivered: 1, whatsappFailed: 1, whatsappNotices: 1 })
  })

  // Its WhatsApp passes wait for WATI, up to ten seconds a message.
  it('is given five minutes to run', () => {
    expect(maxDuration).toBe(300)
  })

  describe('a failure the buyer has not been told about yet', () => {
    // The buyer is told once. Two runs that find the same failure untold at
    // the same moment: one of them marks the order, and only that one writes.
    it('is told once when two runs tell it at the same moment', async () => {
      seedWhatsapp({ whatsapp_error: 'not on WhatsApp' })
      const supabase = giftshopAdminClient()

      await Promise.all([notifyWhatsappFailure(supabase, 'gc1'), notifyWhatsappFailure(supabase, 'gc1')])

      expect(notices()).toHaveLength(1)
    })

    it('is told on the next run', async () => {
      seedWhatsapp({ whatsapp_error: 'not on WhatsApp' })

      const summary = await runCron()

      expect(notices().map((mail) => mail.to)).toEqual(['ana@example.com'])
      expect(order().whatsapp_failure_notified_at).not.toBeNull()
      expect(summary).toMatchObject({ whatsappNotices: 1 })
    })

    it('waits for another run while the mail service refuses the email', async () => {
      seedWhatsapp({ whatsapp_error: 'not on WhatsApp' })
      world.refusedEmailsTo = ['ana@example.com']

      const summary = await runCron()

      expect(order().whatsapp_failure_notified_at).toBeNull()
      expect(summary).toMatchObject({ whatsappNotices: 0 })

      world.refusedEmailsTo = []
      await runCron()
      await runCron()
      expect(notices()).toHaveLength(1)
    })
  })
})
