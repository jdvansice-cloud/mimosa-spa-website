import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import {
  bookRoute, resetWorld, seedCardEngine, seedCardPurchase, seedServiceOrder, world,
} from '@/lib/testing/orderPipelineWorld'

// The orders cron and an order that still waits for its card payment, on a run
// in which the database does not answer one of the reads about it.
//
// The cron asks Tilopay about such an order on every run while it is 4 minutes
// to 2 hours old, and one last time when it is a day old, just before it is
// expired. A read that was not answered used to pass for an answer: "this order
// is not waiting for a card payment", "no order has a card payment open",
// "there is nothing to expire". On the last look that expired an order Tilopay
// had been paid for, with nothing in the log.
//
// The real cron, recovery, pipeline, gift card engine and receipt against an
// in-memory database. Only what leaves the process is replaced: see
// lib/testing/orderPipelineWorld.ts. Tilopay's own record of the order is the
// stand-in below.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

// What Tilopay has on record, by our order number, and what it was asked.
type Transaction = Record<string, unknown>
const tilopay = vi.hoisted(() => ({ transactions: [] as Transaction[], asked: [] as string[], down: false }))
vi.mock('@/lib/payments/tilopay', async () => {
  const { tilopayModule } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...tilopayModule,
    tilopayLogin: async () => 'a-token',
    consultTilopayOrder: async (orderNumber: string) => {
      tilopay.asked.push(orderNumber)
      return tilopay.down ? { ok: false, error: 'HTTP 503' } : { ok: true, transactions: tilopay.transactions }
    },
  }
})

// The cron waits 20 seconds between seeing an approval and taking the order,
// for a redirect that is on its way. Nothing is on its way here.
vi.mock('@/lib/orders/paymentRecovery', async (original) => ({
  ...(await original<typeof import('@/lib/orders/paymentRecovery')>()),
  RECOVERY_GRACE_MS: 0,
}))

import { GET as ordersCron } from './route'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const created = (ms: number) => ({ created_at: ago(ms), updated_at: ago(ms) })

/** Tilopay's record of a payment it approved for one of our orders. */
const approved = (orderNumber: string, over: Transaction = {}): Transaction => ({
  id: '6590904', orderNumber: `ABCDEFGHI-${orderNumber}`, amountCents: 10000, currency: 'USD', code: '1',
  description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
  environment: 'Production', type: 'Payment', date: '2026-12-03 14:31:14', ...over,
})

/** One $100 gift card, never confirmed to the site. Tilopay charged the card for it. */
const chargedGiftCardOrder = (age: number) => {
  seedCardPurchase(1, created(age))
  tilopay.transactions = [approved('MO-0004AB')]
}
/** One $100 massage, never confirmed to the site. Tilopay holds the amount on the card. */
const heldTreatmentOrder = (age: number) => {
  seedServiceOrder(created(age))
  seedCardEngine()
  tilopay.transactions = [approved('MO-0004AB', { capture: 'Authorization' })]
}
/** A second $100 gift card order (MO-0004AC), still waiting for its payment. */
const addSecondOrder = (age: number) => {
  world.tables.orders.push({ ...world.tables.orders[0], id: 'o2', order_number: 'MO-0004AC', ...created(age) })
  world.tables.order_items.push({ ...world.tables.order_items[0], id: 'i2', order_id: 'o2' })
  world.tables.order_payments.push({ ...world.tables.order_payments[0], id: 'p2', order_id: 'o2' })
}

const runCron = async () => {
  const before = world.emails.length
  const res = await ordersCron(new NextRequest('https://mimosa.example/api/cron/orders', {
    headers: { authorization: 'Bearer the-cron-secret' },
  }))
  return { summary: await res.json(), sent: world.emails.slice(before).map((e) => e.subject) }
}
const order = (id = 'o1') => world.tables.orders.find((o) => o.id === id)!
/** The cron runs every ten minutes. */
const tenMinutesLater = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 10 * MINUTE)
}

let log: ReturnType<typeof vi.spyOn>
let errors: ReturnType<typeof vi.spyOn>
const logged = () => errors.mock.calls.map((line: unknown[]) => line.join(' ')).join('\n')

beforeEach(() => {
  resetWorld()
  tilopay.transactions = []
  tilopay.asked = []
  tilopay.down = false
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

// What the two passes do when every read is answered.
describe('the orders cron and an unpaid order, every read answered', () => {
  it('finishes a ten-minute-old gift card order Tilopay was paid for', async () => {
    chargedGiftCardOrder(10 * MINUTE)

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentsRecovered: 1, expired: 0 })
    expect(world.giftCardSales).toHaveLength(1)
  })

  it('finishes a day-old one on the last look, instead of expiring it', async () => {
    chargedGiftCardOrder(25 * HOUR)

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, expired: 0, expiredWithPayment: 0 })
  })

  it('expires a day-old order Tilopay has no payment for', async () => {
    chargedGiftCardOrder(25 * HOUR)
    tilopay.transactions = []

    const cron = await runCron()

    expect(order().status).toBe('expired')
    expect(cron.summary).toMatchObject({ expired: 1, expiredWithPayment: 0 })
  })

  it('expires a day-old treatment order Tilopay holds the amount for, after telling staff and raising the alarm', async () => {
    heldTreatmentOrder(25 * HOUR)

    const cron = await runCron()

    expect(order().status).toBe('expired')
    expect(cron.summary).toMatchObject({ expired: 1, expiredWithPayment: 1, paymentsNeedReview: 1 })
    expect(cron.sent).toEqual(['Pago aprobado en Tilopay sin pedido completado: MO-0004AB, $100.00, transacción 6590904'])
    expect(world.emails[0].html).toContain('El pedido incluye un tratamiento')
    expect(logged()).toMatch(/ALARM: expiring an order Tilopay approved and nobody finished.*MO-0004AB/)
  })

  // Tilopay having no answer is not the database having none: that order is
  // closed with the alarm, as before, for a person to check in Tilopay's portal.
  it('expires a day-old order Tilopay could not be asked about, and raises the alarm', async () => {
    chargedGiftCardOrder(25 * HOUR)
    tilopay.down = true

    const cron = await runCron()

    expect(order().status).toBe('expired')
    expect(cron.summary).toMatchObject({ expired: 1, expiredWithPayment: 1, paymentChecksFailed: 1 })
    expect(logged()).toMatch(/ALARM: expiring an order without an answer from Tilopay.*MO-0004AB/)
  })
})

describe('the last look before a day-old order expires, when the order could not be read', () => {
  it('does not expire a charged order whose row was not answered', async () => {
    chargedGiftCardOrder(25 * HOUR)
    world.rowReadsAnswered = { orders: [false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ expired: 0 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/o1.*could not be read/)
    expect(logged()).toMatch(/not expired.*MO-0004AB/)
  })

  it('does not expire a charged order whose payments were not answered', async () => {
    chargedGiftCardOrder(25 * HOUR)
    // The first read of the payments is the cron's own: which of these orders reached Tilopay.
    world.listReadsAnswered = { order_payments: [true, false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ expired: 0 })
    expect(logged()).toMatch(/o1.*could not be read \(its payments\)/)
  })

  it('finishes that order on the next run', async () => {
    chargedGiftCardOrder(25 * HOUR)
    world.rowReadsAnswered = { orders: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, expired: 0 })
    expect(tilopay.asked).toEqual(['MO-0004AB'])
    expect(world.giftCardSales).toHaveLength(1)
  })

  it('expires it on the next run when Tilopay has no payment for it', async () => {
    chargedGiftCardOrder(25 * HOUR)
    tilopay.transactions = []
    world.rowReadsAnswered = { orders: [false] }
    await runCron()
    expect(order().status).toBe('totals_verified')
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('expired')
    expect(cron.summary).toMatchObject({ expired: 1, expiredWithPayment: 0 })
  })

  it('does not tell staff the wrong thing about a treatment order whose items were not answered, and does not expire it', async () => {
    heldTreatmentOrder(25 * HOUR)
    world.listReadsAnswered = { order_items: [false] }

    const cron = await runCron()

    expect(cron.sent).toEqual([])
    expect(order()).toMatchObject({ status: 'totals_verified', failure_detail: null })
    expect(cron.summary).toMatchObject({ expired: 0, expiredWithPayment: 0 })
    expect(logged()).toMatch(/o1.*could not be read \(its items\)/)
  })

  it('tells staff about the treatment and its held amount on the next run, and then expires it', async () => {
    heldTreatmentOrder(25 * HOUR)
    world.listReadsAnswered = { order_items: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(cron.sent).toEqual(['Pago aprobado en Tilopay sin pedido completado: MO-0004AB, $100.00, transacción 6590904'])
    expect(world.emails[0].html).toContain('El pedido incluye un tratamiento')
    expect(order().status).toBe('expired')
    expect(cron.summary).toMatchObject({ expired: 1, expiredWithPayment: 1 })
  })

  it('still expires, on the same run, the other day-old orders nobody paid for', async () => {
    chargedGiftCardOrder(25 * HOUR)
    addSecondOrder(24 * HOUR + 30 * MINUTE)
    // The oldest order is looked at first: MO-0004AB is the one that cannot be read.
    world.rowReadsAnswered = { orders: [false] }

    const cron = await runCron()

    expect(order('o1').status).toBe('totals_verified')
    expect(order('o2').status).toBe('expired')
    expect(cron.summary).toMatchObject({ expired: 1, expiredWithPayment: 0 })
  })
})

describe('the last look before day-old orders expire, when the cron could not read which orders to look at', () => {
  it('expires nothing when the list of orders to expire was not answered', async () => {
    chargedGiftCardOrder(25 * HOUR)
    // The cron reads lists of orders three times: the stuck ones, the ones to ask Tilopay about, the ones to expire.
    world.listReadsAnswered = { orders: [true, true, false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ expired: 0 })
    expect(logged()).toMatch(/nothing was expired/)
  })

  it('reads the list again on the next run, and finishes the order Tilopay was paid for', async () => {
    chargedGiftCardOrder(25 * HOUR)
    world.listReadsAnswered = { orders: [true, true, false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, expired: 0 })
  })

  it('expires nothing when it could not read which of them reached Tilopay', async () => {
    chargedGiftCardOrder(25 * HOUR)
    world.listReadsAnswered = { order_payments: [false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ expired: 0 })
    expect(logged()).toMatch(/nothing was expired/)
  })

  it('asks which of them reached Tilopay again on the next run, and finishes the order Tilopay was paid for', async () => {
    chargedGiftCardOrder(25 * HOUR)
    world.listReadsAnswered = { order_payments: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, expired: 0 })
  })
})

describe('an ordinary pass over a ten-minute-old order that could not be read', () => {
  it('counts the check as failed and says which order, instead of passing it over in silence', async () => {
    chargedGiftCardOrder(10 * MINUTE)
    world.rowReadsAnswered = { orders: [false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentChecksFailed: 1, paymentsRecovered: 0 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/o1.*could not be read/)
  })

  it('finishes the order on the next run', async () => {
    chargedGiftCardOrder(10 * MINUTE)
    world.rowReadsAnswered = { orders: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1 })
  })

  it('does the same for an order whose payments were not answered', async () => {
    chargedGiftCardOrder(10 * MINUTE)
    // The first read of the payments is the cron's own: which of these orders reached Tilopay.
    world.listReadsAnswered = { order_payments: [true, false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentChecksFailed: 1, paymentsRecovered: 0 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/o1.*could not be read \(its payments\)/)
  })

  it('does not tell staff the wrong thing about a treatment order whose items were not answered', async () => {
    heldTreatmentOrder(10 * MINUTE)
    world.listReadsAnswered = { order_items: [false] }

    const cron = await runCron()

    expect(cron.sent).toEqual([])
    expect(order().failure_detail).toBeNull()
    expect(cron.summary).toMatchObject({ paymentChecksFailed: 1, paymentsNeedReview: 0 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/o1.*could not be read \(its items\)/)
  })

  it('tells them about the treatment and its held amount on the next run', async () => {
    heldTreatmentOrder(10 * MINUTE)
    world.listReadsAnswered = { order_items: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(cron.sent).toEqual(['Pago aprobado en Tilopay sin pedido completado: MO-0004AB, $100.00, transacción 6590904'])
    expect(world.emails[0].html).toContain('El pedido incluye un tratamiento')
    expect(cron.summary).toMatchObject({ paymentsNeedReview: 1 })
  })

  it('goes on to the other orders of the same pass', async () => {
    chargedGiftCardOrder(30 * MINUTE)
    addSecondOrder(10 * MINUTE)
    tilopay.transactions.push(approved('MO-0004AC', { id: '6590905' }))
    // The newest order is asked about first: MO-0004AC is the one that cannot be read.
    world.rowReadsAnswered = { orders: [false] }

    const cron = await runCron()

    expect(order('o2').status).toBe('totals_verified')
    expect(order('o1').status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsChecked: 2, paymentChecksFailed: 1, paymentsRecovered: 1 })
  })
})

describe('an ordinary pass, when the cron could not read which orders wait for a payment', () => {
  it('says so when the list of orders was not answered', async () => {
    chargedGiftCardOrder(10 * MINUTE)
    // The second list of orders the cron reads, after the stuck ones.
    world.listReadsAnswered = { orders: [true, false] }

    const cron = await runCron()

    expect(cron.summary).toMatchObject({ paymentsChecked: 0 })
    expect(logged()).toMatch(/payment recovery pass failed.*could not be read/)
  })

  it('says so when their card payments were not answered', async () => {
    chargedGiftCardOrder(10 * MINUTE)
    world.listReadsAnswered = { order_payments: [false] }

    const cron = await runCron()

    expect(cron.summary).toMatchObject({ paymentsChecked: 0 })
    expect(logged()).toMatch(/payment recovery pass failed.*could not be read/)
  })

  it('asks about the order on the next run', async () => {
    chargedGiftCardOrder(10 * MINUTE)
    world.listReadsAnswered = { orders: [true, false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1 })
  })
})

// Taking a paid order is a guarded write: it changes no row when the redirect
// (or another run) took the order first, and the recovery then stands down.
// A write the database did not answer changes no row either, and is not that.
describe('the last look before a day-old order expires, when marking the order paid was not answered', () => {
  it('does not expire the order Tilopay was paid for', async () => {
    chargedGiftCardOrder(25 * HOUR)
    // The first write to the order on this run: Tilopay confirmed the payment, the order is marked paid.
    world.writesTaken = { orders: [false] }

    const cron = await runCron()

    expect(order().status).toBe('totals_verified')
    expect(cron.summary).toMatchObject({ expired: 0, paymentChecksFailed: 1 })
    expect(logged()).toMatch(/o1.*could not be marked as paid/)
    expect(logged()).toMatch(/not expired.*MO-0004AB/)
  })

  it('finishes it on the next run', async () => {
    chargedGiftCardOrder(25 * HOUR)
    world.writesTaken = { orders: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, expired: 0 })
    expect(world.giftCardSales).toHaveLength(1)
  })
})

// The orders to close are named by id, in the request that asks which of them
// reached Tilopay and in the one that closes them, and a request only takes so
// many. A pile too large for one request would fail that read on every run,
// and nothing would ever be closed.
describe('the orders cron, with more day-old orders than one run closes', () => {
  it('closes the hundred oldest, and the rest on the next run', async () => {
    seedCardPurchase(1, created(25 * HOUR))
    for (let n = 1; n <= 100; n++) {
      world.tables.orders.push({
        ...world.tables.orders[0], id: `d${n}`, order_number: `MO-D${n}`, status: 'draft', ...created(26 * HOUR + n * MINUTE),
      })
    }

    const cron = await runCron()

    expect(cron.summary).toMatchObject({ expired: 100 })
    expect(order('o1').status).toBe('totals_verified')
    expect(tilopay.asked).toEqual([])

    tenMinutesLater()
    const next = await runCron()

    expect(next.summary).toMatchObject({ expired: 1, paymentsChecked: 1 })
    expect(order('o1').status).toBe('expired')
    expect(tilopay.asked).toEqual(['MO-0004AB'])
  })
})
