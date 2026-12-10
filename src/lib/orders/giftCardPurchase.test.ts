import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import {
  bookRoute, resetWorld, seedCardEngine, seedCardPurchase, seedMixedOrder, seedPaidCardPurchase, world,
} from '@/lib/testing/orderPipelineWorld'

// A paid purchase from the pipeline to the last email, with the real gift card
// engine and the real receipt. Only what leaves the process is replaced
// (database, Mindbody, Tilopay, invoicing, mail): see lib/testing/orderPipelineWorld.ts.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

// `after` only runs inside a request Next is serving. Here it keeps the work,
// so a test can look at the response first and run the rest when it chooses.
const afterTasks = vi.hoisted(() => [] as Array<() => unknown>)
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    afterTasks.push(task)
  },
}))

import { createClient } from '@supabase/supabase-js'
import { loadOrder, runPaidOrderPipeline } from './pipeline'
import { sendOrderReceipt } from './orderReceipt'
import { GET as checkoutCallback } from '@/app/api/checkout/callback/route'

const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example')
const mindbody = () => world.calls.filter((c) => c.startsWith('mindbody:'))
const emails = () => world.emails.map((e) => `${e.kind} to ${e.to}`)
const cards = () => world.tables.gc_orders

let log: ReturnType<typeof vi.spyOn>
const logged = () => log.mock.calls.map((line: unknown[]) => line.join(' '))

beforeEach(() => {
  resetWorld()
  afterTasks.length = 0
  vi.stubGlobal('fetch', bookRoute)
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  log.mockRestore()
})

describe('a purchase of two gift cards', () => {
  it('looks the buyer up in Mindbody once and asks for the payment methods once', async () => {
    seedPaidCardPurchase(2)

    expect(await run()).toEqual({ ok: true })

    expect(mindbody()).toEqual([
      'mindbody:client-search',
      'mindbody:payment-methods',
      'mindbody:giftcard-sale MW-000001 to client 4001',
      'mindbody:giftcard-sale MW-000002 to client 4001',
    ])
    expect(cards().map((c) => [c.order_number, c.status, c.mindbody_status, c.mindbody_tender])).toEqual([
      ['MO-0004AB-G1', 'fulfilled', 'registered', 'Visa/MC Web'],
      ['MO-0004AB-G2', 'fulfilled', 'registered', 'Visa/MC Web'],
    ])
  })

  it('sends one gift email per card, one receipt and one staff notice', async () => {
    seedPaidCardPurchase(2)

    await run()

    expect(emails()).toEqual([
      'gift to luis@example.com',
      'gift to luis@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
    expect(world.emails[3].subject).toBe('Venta online MO-0004AB: 2 gift cards · $200.00')
    expect(world.tables.orders[0].status).toBe('fulfilled')
  })

  it('sells and sends nothing twice when the finished purchase is run again', async () => {
    seedPaidCardPurchase(2)
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(mindbody().filter((c) => c.startsWith('mindbody:giftcard-sale'))).toHaveLength(2)
    expect(world.tables.gift_cards).toHaveLength(2)
    expect(emails()).toHaveLength(4)
  })

  it('creates a buyer Mindbody does not know once, and sells both cards to that client', async () => {
    seedPaidCardPurchase(2)
    world.mindbodyClients = []

    await run()

    expect(mindbody()).toEqual([
      'mindbody:client-search',
      'mindbody:client-create',
      'mindbody:payment-methods',
      'mindbody:giftcard-sale MW-000001 to client 5001',
      'mindbody:giftcard-sale MW-000002 to client 5001',
    ])
  })

  // A lookup that failed is not what the next card goes by: it asks again.
  it('asks Mindbody again for the second card when the lookup failed for the first', async () => {
    seedPaidCardPurchase(2)
    world.clientSearchFailures = 1

    await run()

    expect(mindbody()).toEqual([
      'mindbody:client-search',
      'mindbody:client-search',
      'mindbody:payment-methods',
      'mindbody:giftcard-sale MW-000002 to client 4001',
    ])
    expect(cards().map((c) => [c.order_number, c.mindbody_status])).toEqual([
      ['MO-0004AB-G1', 'failed'],
      ['MO-0004AB-G2', 'registered'],
    ])
    // Both cards exist and were delivered; the cron retries the first one's registration.
    expect(emails().filter((e) => e.startsWith('gift'))).toHaveLength(2)
  })

  // Mindbody answered, with a list that has nothing in it. That is no list to
  // sell the other cards by either.
  it('asks for the payment methods again when Mindbody answered with none for the first card', async () => {
    seedPaidCardPurchase(2)
    world.emptyPaymentMethodAnswers = 1

    await run()

    expect(mindbody()).toEqual([
      'mindbody:client-search',
      'mindbody:payment-methods',
      'mindbody:payment-methods',
      'mindbody:giftcard-sale MW-000002 to client 4001',
    ])
    expect(cards().map((c) => [c.order_number, c.mindbody_status])).toEqual([
      ['MO-0004AB-G1', 'failed'],
      ['MO-0004AB-G2', 'registered'],
    ])
  })

  it('logs where the time of each card went', async () => {
    seedPaidCardPurchase(2)

    await run()

    const step = '\\d+\\.\\d s'
    const line = (card: string) => new RegExp(
      `^gift card ${card} issued in ${step}: ` +
      `card ${step} · client lookup ${step} · payment methods ${step} · Mindbody sale ${step} · emails ${step}$`
    )
    expect(logged()).toContainEqual(expect.stringMatching(line('MO-0004AB-G1')))
    expect(logged()).toContainEqual(expect.stringMatching(line('MO-0004AB-G2')))
  })

  it('logs how long the whole purchase took to finish', async () => {
    seedPaidCardPurchase(2)

    await run()

    expect(logged()).toContainEqual(
      expect.stringMatching(/^order MO-0004AB finished in \d+\.\d s: .*gift cards \d+\.\d s · receipt \d+\.\d s$/)
    )
  })
})

describe('a purchase of a card picked up at a spa and a card sent by email', () => {
  /** Two $100 cards: the first for Luis, `first` its delivery; the second emailed to Eva. */
  const seed = (first: Record<string, unknown>) => {
    seedPaidCardPurchase(2)
    Object.assign(world.tables.order_items[0], { gc_recipient_email: null, gc_message: 'Para ti', ...first })
    Object.assign(world.tables.order_items[1], { gc_recipient_name: 'Eva', gc_recipient_email: 'eva@example.com', gc_delivery_method: 'email' })
  }
  const pickup = { gc_delivery_method: 'pickup', gc_pickup_config_id: 'cfg-cde' }

  it('makes two cards, the first for pick-up at the spa and the second exactly as before', async () => {
    seed(pickup)

    expect(await run()).toEqual({ ok: true })

    const [picked, mailed] = cards()
    expect(picked).toMatchObject({ order_number: 'MO-0004AB-G1', status: 'fulfilled', pickup_config_id: 'cfg-cde',
      recipient_name: 'Luis', gift_message: 'Para ti', recipient_email: null, recipient_phone: null,
      delivery_email: false, delivery_whatsapp: false, scheduled_send_at: null, total_cents: 10000 })
    expect(mailed).toMatchObject({ order_number: 'MO-0004AB-G2', status: 'fulfilled', recipient_email: 'eva@example.com',
      delivery_email: true, total_cents: 10000 })
    expect(mailed).not.toHaveProperty('pickup_config_id')
  })

  it('sends the gift email to the emailed card only, and the receipt and staff notice as usual', async () => {
    seed(pickup)

    await run()

    expect(emails()).toEqual([
      'gift to eva@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
    expect(world.calls.filter((c) => c.startsWith('whatsapp:'))).toEqual([])
  })

  it('asks Mindbody for exactly what a purchase with no pick-up asks (same branch, same amounts)', async () => {
    seed({ gc_delivery_method: 'self' })
    await run()
    const plain = { calls: mindbody(), sales: world.giftCardSales, branches: world.giftCardSaleBranches }

    resetWorld()
    seed(pickup)
    await run()

    expect({ calls: mindbody(), sales: world.giftCardSales, branches: world.giftCardSaleBranches }).toEqual(plain)
    expect(plain.sales.map((s) => s.amount)).toEqual([100, 100])
  })
})

describe('the emails of a purchase with a card picked up at a spa', () => {
  const seed = (spa: Record<string, unknown> = {}) => {
    seedPaidCardPurchase(2)
    Object.assign(world.tables.order_items[0], { gc_recipient_email: null, gc_delivery_method: 'pickup', gc_pickup_config_id: 'cfg-cde' })
    Object.assign(world.tables.order_items[1], { gc_recipient_name: 'Eva', gc_recipient_email: 'eva@example.com', gc_delivery_method: 'email' })
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true, pickup_notify_email: 'cde@mimosa.example', ...spa },
    ]
  }
  const mail = (to: string) => world.emails.find((e) => e.to === to)!

  it('tells the buyer where to pick it up, and still gives the link to the digital card', async () => {
    seed()
    await run()

    const receipt = mail('ana@example.com').html
    expect(receipt).toContain('Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.')
    expect(receipt).toContain(`https://mimosa.example/gift/${world.tables.gift_cards[0].view_token}`)
  })

  it('tells staff where it is picked up, and sends the spa its own notice', async () => {
    seed()
    await run()

    expect(emails()).toEqual([
      'gift to eva@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
      'purchase to cde@mimosa.example',
    ])
    expect(mail('ventas@mimosa.example').html).toContain('Luis (MW-000001) · Para recoger en Costa del Este')
    const notice = mail('cde@mimosa.example')
    expect(notice.subject).toBe('Para recoger en Costa del Este: 1 gift card · MO-0004AB')
    expect(notice.html).toContain('Luis (MW-000001)')
    expect(notice.html).not.toContain('Eva')
  })

  it('sends no spa notice when the spa has no address', async () => {
    seed({ pickup_notify_email: null })
    await run()
    expect(emails()).toEqual(['gift to eva@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it.each([
    ['refused', () => { world.refusedEmailsTo = ['cde@mimosa.example'] }],
    ['unreachable', () => { world.throwingEmailsTo = ['cde@mimosa.example'] }],
  ])('finishes the purchase as usual when the spa notice is %s', async (_how, failIt) => {
    seed()
    failIt()

    expect(await run()).toEqual({ ok: true })

    expect(emails()).toEqual(['gift to eva@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(world.tables.orders[0].status).toBe('fulfilled')
    expect(cards().every((c) => c.receipt_sent_at)).toBe(true)
  })

  it('still sends the receipt, naming "el spa", when the spa cannot be read', async () => {
    seed()
    world.failedReads = ['gift_card_serial_config']

    expect(await run()).toEqual({ ok: true })

    expect(mail('ana@example.com').html).toContain('Para recoger en el spa: te avisaremos por correo cuando esté lista.')
    expect(emails()).toEqual(['gift to eva@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  // The column comes from a migration run by hand after this code ships.
  it('reads no spa for a purchase with no pick-up card', async () => {
    seedPaidCardPurchase(2)
    world.failedReads = Array.from({ length: 20 }, () => 'gift_card_serial_config')
    await run()
    expect(world.failedReads).toHaveLength(20)
  })
})

describe('a massage and a gift card in one bag', () => {
  // The sale's dry run, the sale itself and the card all pay with the same tender.
  it('asks Mindbody for the payment methods once', async () => {
    seedMixedOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242' })
    seedCardEngine()

    expect(await run()).toEqual({ ok: true })

    expect(mindbody()).toEqual([
      'mindbody:payment-methods',
      'mindbody:preflight',
      'mindbody:sale',
      'mindbody:client-search',
      'mindbody:giftcard-sale MW-000001 to client 4001',
    ])
    expect(world.tables.orders[0].status).toBe('fulfilled')
  })
})

// Invoicing decides by a sale's first line: the appointment's sale must hold
// the treatment alone, and each card must be sold on its own.
describe('an appointment and a gift card in one paid order', () => {
  it('posts the treatment sale without the card line, and the card as its own sale', async () => {
    seedMixedOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242' })
    seedCardEngine()

    expect(await run()).toEqual({ ok: true })

    expect(world.postedCarts).toEqual([{ items: [expect.objectContaining({ type: 'Service', metadataId: 22 })] }])
    expect(world.giftCardSales).toHaveLength(1)
    expect(world.giftCardSales[0]).toMatchObject({ barcodeId: 'MW-000001', amount: 100 })
  })
})

// The whole way: Tilopay sends the buyer's browser to the checkout callback,
// and the buyer waits on the payment page until it answers.
const comeBack = () => {
  const url = new URL('https://mimosa.example/api/checkout/callback')
  const redirect = {
    order: 'MO-0004AB', code: '1', tpt: '6590904', auth: '123456', brand: 'Visa', 'last-digits': '4242',
    OrderHash: 'signed-by-tilopay',
  }
  for (const [name, value] of Object.entries(redirect)) url.searchParams.set(name, value)
  return checkoutCallback(new NextRequest(url))
}
const afterTheResponse = async () => {
  for (const task of afterTasks.splice(0)) await task()
}
const order = () => world.tables.orders[0]

describe('the buyer of two gift cards coming back from the payment page', () => {
  beforeEach(() => seedCardPurchase(2))

  it('is sent to the thank-you page before anything is asked of Mindbody or mailed', async () => {
    const res = await comeBack()

    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toMatch(/^https:\/\/mimosa\.example\/es\/checkout\/gracias\?o=MO-0004AB&k=\w+$/)
    expect(world.calls).toEqual([])
    expect(world.emails).toEqual([])
    expect(cards()).toEqual([])
  })

  it('has paid as far as the records go by then: the order and its card payment say captured', async () => {
    await comeBack()

    expect(order()).toMatchObject({ status: 'captured' })
    expect(order().captured_at).toBeTruthy()
    expect(world.tables.order_payments[0]).toMatchObject({
      status: 'captured', tilopay_tpt: '6590904', tilopay_auth: '123456', tilopay_method: '||Visa|4242',
    })
  })

  it('gets both cards, one receipt and one staff notice once the response is out', async () => {
    await comeBack()
    await afterTheResponse()

    expect(mindbody()).toEqual([
      'mindbody:client-search',
      'mindbody:payment-methods',
      'mindbody:giftcard-sale MW-000001 to client 4001',
      'mindbody:giftcard-sale MW-000002 to client 4001',
    ])
    expect(emails()).toEqual([
      'gift to luis@example.com',
      'gift to luis@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
    expect(order().status).toBe('fulfilled')
  })

  it('gets nothing twice by opening the redirect again, before or after the cards are issued', async () => {
    await comeBack()
    const early = await comeBack()
    await afterTheResponse()
    const late = await comeBack()
    await afterTheResponse()

    expect(early.headers.get('location')).toContain('/es/checkout/gracias?o=MO-0004AB')
    expect(late.headers.get('location')).toContain('/es/checkout/gracias?o=MO-0004AB')
    expect(world.tables.gift_cards).toHaveLength(2)
    expect(mindbody().filter((c) => c.startsWith('mindbody:giftcard-sale'))).toHaveLength(2)
    expect(emails()).toHaveLength(4)
  })

  // The run after the response never happened (the server was stopped). The
  // orders cron finds the order paid and unfinished and runs the pipeline.
  it('still gets everything, once, when the work after the response was lost and the cron runs the order', async () => {
    await comeBack()
    afterTasks.length = 0

    expect(await run()).toEqual({ ok: true })

    expect(world.tables.gift_cards).toHaveLength(2)
    expect(emails()).toHaveLength(4)
    expect(order().status).toBe('fulfilled')
  })
})

// The card was only authorized. Whether the time could be booked and the hold
// captured decides the page the buyer sees, so those two happen before the
// answer; the sale, the gift card and the emails after it.
describe('the buyer of a massage and a gift card coming back from the payment page', () => {
  beforeEach(() => {
    seedMixedOrder()
    seedCardEngine()
  })

  it('is booked and charged, and nothing more, before being sent to the thank-you page', async () => {
    const res = await comeBack()

    expect(res.headers.get('location')).toContain('/es/checkout/gracias?o=MO-0004AB&k=')
    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(order()).toMatchObject({ status: 'captured' })
    expect(order().captured_at).toBeTruthy()
    expect(world.tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904' })
    expect(cards()).toEqual([])
    expect(world.emails).toEqual([])
  })

  it('gets the sale, the gift card and the receipt once the response is out, booked and charged once', async () => {
    await comeBack()
    await afterTheResponse()

    expect(world.calls).toEqual([
      'book',
      'tilopay:capture',
      'mindbody:payment-methods',
      'mindbody:preflight',
      'invoice',
      'mindbody:sale',
      'mindbody:client-search',
      'mindbody:giftcard-sale MW-000001 to client 4001',
    ])
    expect(emails()).toEqual([
      'gift to luis@example.com',
      'purchase to ana@example.com',
      'purchase to ventas@mimosa.example',
    ])
    expect(order().status).toBe('fulfilled')
  })
})

// The cards exist and the receipt has not gone out: what the cron finds owed.
const owedAReceipt = async () => {
  seedPaidCardPurchase(2)
  await run()
  for (const card of cards()) card.receipt_sent_at = null
  world.emails = []
}
const sendReceipt = async () => {
  const supabase = createClient('https://db.example', 'key')
  return sendOrderReceipt(supabase, (await loadOrder(supabase, 'o1'))!)
}

// The staff notice goes out with the receipt, once, to an address kept in the
// shop settings. A receipt sent while they cannot be read would be marked as
// sent with no notice ever following it.
describe('the receipt of a purchase whose cards are issued, when the shop settings cannot be read', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('is held: nothing is sent and no card is marked, so the cron tries again', async () => {
    await owedAReceipt()
    world.failedReads = ['gc_shop_settings']

    expect(await sendReceipt()).toEqual({ sent: false, reason: 'not_ready' })

    expect(world.emails).toEqual([])
    expect(cards().map((c) => c.receipt_sent_at)).toEqual([null, null])
  })

  it('goes out with its staff notice on the next try', async () => {
    await owedAReceipt()
    world.failedReads = ['gc_shop_settings']
    await sendReceipt()

    expect(await sendReceipt()).toEqual({ sent: true })

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })
})

// The receipt is where the buyer gets each card's code and its link, and it
// goes once. Built while the cards could not be read, it went out with neither,
// and the staff notice listed every card as "s/n".
describe('the receipt of a purchase whose cards are issued, when the cards cannot be read', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('is held: nothing is sent and no card is marked, so the cron tries again', async () => {
    await owedAReceipt()
    world.failedReads = ['gift_cards']

    expect(await sendReceipt()).toEqual({ sent: false, reason: 'not_ready' })

    expect(world.emails).toEqual([])
    expect(cards().map((c) => c.receipt_sent_at)).toEqual([null, null])
  })

  it('goes out once on the next try, with its staff notice and every card’s code and link', async () => {
    await owedAReceipt()
    world.failedReads = ['gift_cards']
    await sendReceipt()

    expect(await sendReceipt()).toEqual({ sent: true })
    expect(await sendReceipt()).toEqual({ sent: false, reason: 'already_sent' })

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    const [receipt, notice] = world.emails
    expect(world.tables.gift_cards).toHaveLength(2)
    for (const card of world.tables.gift_cards) {
      expect(receipt.html).toContain(card.serial)
      expect(receipt.html).toContain(`https://mimosa.example/gift/${card.view_token}`)
      expect(notice.html).toContain(`(${card.serial})`)
    }
  })

  // An answer that leaves out a card the purchase names is not an answer either.
  it('is held too when the answer has fewer cards than the purchase names', async () => {
    await owedAReceipt()
    world.tables.gift_cards.pop()

    expect(await sendReceipt()).toEqual({ sent: false, reason: 'not_ready' })

    expect(world.emails).toEqual([])
    expect(cards().map((c) => c.receipt_sent_at)).toEqual([null, null])
  })
})

// A card that meets an active bonus rule earns its buyer a bonus card, and the
// purchase receipt is the only place the buyer is told about it (a card bought
// through the bag sends no receipt of its own). Sent while the bonus cards
// could not be read, it went out with no word of them, and it goes once.
describe('the receipt of a purchase whose cards earned bonus cards, when the bonus cards cannot be read', () => {
  // Each $100 card of the purchase earns a $25 bonus card.
  const owedAReceiptThatNamesBonusCards = async () => {
    seedPaidCardPurchase(2)
    world.tables.bonus_rules = [{
      id: 'rule1', name: 'Compra $100+ → Bonus $25', is_active: true, min_total_cents: 10000,
      bonus_cents: 2500, validity_days: 90, starts_at: null, ends_at: null,
    }]
    await run()
    for (const card of cards()) card.receipt_sent_at = null
    world.emails = []
  }
  const bonusCards = () => world.tables.bonus_cards ?? []

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('is held: nothing is sent and no card is marked, so the cron tries again', async () => {
    await owedAReceiptThatNamesBonusCards()
    world.failedReads = ['bonus_cards']

    expect(await sendReceipt()).toEqual({ sent: false, reason: 'not_ready' })

    expect(world.emails).toEqual([])
    expect(cards().map((c) => c.receipt_sent_at)).toEqual([null, null])
  })

  it('goes out once on the next try, with its staff notice, and names both bonus cards', async () => {
    await owedAReceiptThatNamesBonusCards()
    world.failedReads = ['bonus_cards']
    await sendReceipt()

    expect(await sendReceipt()).toEqual({ sent: true })
    expect(await sendReceipt()).toEqual({ sent: false, reason: 'already_sent' })

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(bonusCards()).toHaveLength(2)
    for (const bonus of bonusCards()) {
      expect(world.emails[0].html).toContain(`bonus card de $25 (${bonus.serial})`)
    }
  })

  // An answer that leaves out a bonus card the purchase names is not an answer either.
  it('is held too when the answer has fewer bonus cards than the purchase names', async () => {
    await owedAReceiptThatNamesBonusCards()
    bonusCards().pop()

    expect(await sendReceipt()).toEqual({ sent: false, reason: 'not_ready' })

    expect(world.emails).toEqual([])
    expect(cards().map((c) => c.receipt_sent_at)).toEqual([null, null])
  })

  // "No card of this purchase earned a bonus" is an answer, and the bonus cards
  // are not asked for: the receipt does not wait on a table it has no use for.
  it('goes out at once for a purchase none of whose cards earned one, whatever the bonus cards table does', async () => {
    await owedAReceipt()
    world.failedReads = ['bonus_cards']

    expect(await sendReceipt()).toEqual({ sent: true })

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(world.emails[0].html).not.toContain('bonus card')
  })
})
