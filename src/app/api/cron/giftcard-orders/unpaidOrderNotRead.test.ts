import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, world } from '@/lib/testing/orderPipelineWorld'
import { seedShop, shopOrder } from '@/lib/testing/giftShopOrder'

// The gift card cron and an order of the standalone shop that still waits for
// its card payment, on a run in which the database does not answer one of the
// reads or writes about it.
//
// The cron asks Tilopay about such an order on every run while it is 4 minutes
// to 2 hours old, and one last time when it is a day old, just before it is
// abandoned. The shop charges the card at once, so an order Tilopay approved
// is money taken.
//
// The real cron, recovery, card engine and emails against an in-memory
// database. Only what leaves the process is replaced: see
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
const tilopay = vi.hoisted(() => ({
  transactions: [] as Transaction[],
  asked: [] as string[],
  down: false,
  /** How long Tilopay takes to answer one question, on the test's clock (see `tilopayAnswersSlowly`). */
  answersInMs: 0,
}))
vi.mock('@/lib/payments/tilopay', async () => {
  const { tilopayModule } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...tilopayModule,
    tilopayLogin: async () => 'a-token',
    consultTilopayOrder: async (orderNumber: string) => {
      tilopay.asked.push(orderNumber)
      if (tilopay.answersInMs) vi.setSystemTime(Date.now() + tilopay.answersInMs)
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

import { GET as giftCardCron } from './route'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const created = (ms: number) => ({ created_at: ago(ms), updated_at: ago(ms) })

const NUMBER = 'GC261204-A1B2C3'
const SECOND_NUMBER = 'GC261204-D4E5F6'

/** Tilopay's record of a payment it approved for one of our orders. */
const approved = (orderNumber: string, over: Transaction = {}): Transaction => ({
  id: '6590904', orderNumber: `ABCDEFGHI-${orderNumber}`, amountCents: 10000, currency: 'USD', code: '1',
  description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
  environment: 'Production', type: 'Payment', date: '2026-12-03 14:31:14', ...over,
})

/** A $100 card bought in the shop, never confirmed to the site. */
const waitingOrder = (age: number, over: Record<string, unknown> = {}) =>
  shopOrder({ status: 'pending', paid_at: null, tilopay_tpt: null, tilopay_method: null, ...created(age), ...over })
/** That order, and Tilopay charged the card for it. */
const chargedShopOrder = (age: number) => {
  seedShop(waitingOrder(age))
  tilopay.transactions = [approved(NUMBER)]
}
/** A second order (gc2), still waiting for its payment. */
const addSecondOrder = (age: number) => {
  world.tables.gc_orders.push(waitingOrder(age, { id: 'gc2', order_number: SECOND_NUMBER }))
}

const runCron = async () => {
  const before = world.emails.length
  const res = await giftCardCron(new NextRequest('https://mimosa.example/api/cron/giftcard-orders', {
    headers: { authorization: 'Bearer the-cron-secret' },
  }))
  return { summary: await res.json(), sent: world.emails.slice(before).map((e) => e.subject) }
}
const order = (id = 'gc1') => world.tables.gc_orders.find((o) => o.id === id)!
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
  tilopay.answersInMs = 0
  vi.stubEnv('CRON_SECRET', 'the-cron-secret')
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  log.mockRestore()
  errors.mockRestore()
})

// What the two passes do when every read is answered.
describe('the gift card cron and an unpaid shop order, every read answered', () => {
  it('finishes a ten-minute-old order Tilopay was paid for', async () => {
    chargedShopOrder(10 * MINUTE)

    const cron = await runCron()

    expect(order()).toMatchObject({ status: 'fulfilled', tilopay_tpt: '6590904' })
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentsRecovered: 1, abandoned: 0 })
    expect(world.giftCardSales).toHaveLength(1)
    expect(cron.sent).toContain(`Pedido completado tras verificar el pago en Tilopay: ${NUMBER}, $100.00, transacción 6590904`)
  })

  it('finishes a day-old one on the last look, instead of abandoning it', async () => {
    chargedShopOrder(25 * HOUR)

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, abandoned: 0 })
    expect(tilopay.asked).toEqual([NUMBER])
  })

  it('abandons a day-old order Tilopay has no payment for', async () => {
    chargedShopOrder(25 * HOUR)
    tilopay.transactions = []

    const cron = await runCron()

    expect(order().status).toBe('abandoned')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, abandoned: 1 })
  })

  it('leaves an unpaid order alone until it is a day old', async () => {
    chargedShopOrder(23 * HOUR)
    tilopay.transactions = []

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ abandoned: 0 })
  })

  // The two below are today's rule for a payment Tilopay approved and nobody
  // finished, and for one it could not be asked about: the order is abandoned.
  // Unlike the orders cron, no line in the log marks either as an abandon with
  // a payment behind it.
  it('abandons a day-old order Tilopay approved for another amount, after telling staff', async () => {
    chargedShopOrder(25 * HOUR)
    tilopay.transactions = [approved(NUMBER, { amountCents: 500 })]

    const cron = await runCron()

    expect(cron.sent).toEqual([`Pago aprobado en Tilopay sin pedido completado: ${NUMBER}, $100.00, transacción 6590904`])
    expect(order().status).toBe('abandoned')
    expect(cron.summary).toMatchObject({ abandoned: 1, paymentsNeedReview: 1 })
  })

  it('abandons a day-old order Tilopay could not be asked about', async () => {
    chargedShopOrder(25 * HOUR)
    tilopay.down = true

    const cron = await runCron()

    expect(order().status).toBe('abandoned')
    expect(cron.summary).toMatchObject({ abandoned: 1, paymentChecksFailed: 1 })
  })
})

// "Skipped" is the answer for an order the database described as not pending.
// A row it did not answer for used to get the same answer, in silence.
describe('an ordinary pass over a ten-minute-old shop order that could not be read', () => {
  it('counts the check as failed and says which order, instead of passing it over in silence', async () => {
    chargedShopOrder(10 * MINUTE)
    world.rowReadsAnswered = { gc_orders: [false] }

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentChecksFailed: 1, paymentsRecovered: 0 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/gc1.*could not be read/)
  })

  it('finishes the order on the next run', async () => {
    chargedShopOrder(10 * MINUTE)
    world.rowReadsAnswered = { gc_orders: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1 })
    expect(world.giftCardSales).toHaveLength(1)
  })

  it('goes on to the other orders of the same pass', async () => {
    chargedShopOrder(30 * MINUTE)
    addSecondOrder(10 * MINUTE)
    tilopay.transactions.push(approved(SECOND_NUMBER, { id: '6590905' }))
    // The newest order is asked about first: gc2 is the one that cannot be read.
    world.rowReadsAnswered = { gc_orders: [false] }

    const cron = await runCron()

    expect(order('gc2').status).toBe('pending')
    expect(order('gc1').status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsChecked: 2, paymentChecksFailed: 1, paymentsRecovered: 1 })
  })
})

describe('an ordinary pass, when the cron could not read which shop orders wait for a payment', () => {
  it('says so when the list of orders was not answered', async () => {
    chargedShopOrder(10 * MINUTE)
    // The first list of orders the cron reads.
    world.listReadsAnswered = { gc_orders: [false] }

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ paymentsChecked: 0 })
    expect(logged()).toMatch(/payment recovery pass failed.*could not be read/)
  })

  it('asks about the order on the next run', async () => {
    chargedShopOrder(10 * MINUTE)
    world.listReadsAnswered = { gc_orders: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1 })
  })
})

// The cron reads which orders are a day old, looks at each one last time, and
// abandons them. A list that was not answered is not "no order to look at".
describe('the last look before day-old shop orders are abandoned, when the cron could not read which orders to look at', () => {
  // The cron reads lists of shop orders six times: the ones to ask Tilopay
  // about, the paid ones not finished, the deliveries due, the check that the
  // sender-name column exists (made with the shop's settings), the failed
  // Mindbody sales, and the ones to abandon.
  const theListToAbandonIsNotAnswered = () => {
    world.listReadsAnswered = { gc_orders: [true, true, true, true, true, false] }
  }

  it('abandons nothing when the list of orders to abandon was not answered', async () => {
    chargedShopOrder(25 * HOUR)
    theListToAbandonIsNotAnswered()

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ abandoned: 0 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/nothing was abandoned/)
  })

  it('reads the list again on the next run, and finishes the order Tilopay was paid for', async () => {
    chargedShopOrder(25 * HOUR)
    theListToAbandonIsNotAnswered()
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, abandoned: 0 })
    expect(tilopay.asked).toEqual([NUMBER])
  })
})

// One run looks at 25 day-old orders. The update that followed abandoned every
// pending day-old order, by status and age: also the ones the run had not
// looked at.
describe('the gift card cron, with more day-old shop orders than one run looks at', () => {
  /** Twenty-five older orders nobody paid for, and after them the one Tilopay was paid for. */
  const twentyFiveUnpaidAndOnePaid = () => {
    seedShop(waitingOrder(26 * HOUR + MINUTE, { id: 'u1', order_number: 'GC261203-U1' }))
    for (let n = 2; n <= 25; n++) {
      world.tables.gc_orders.push(waitingOrder(26 * HOUR + n * MINUTE, { id: `u${n}`, order_number: `GC261203-U${n}` }))
    }
    world.tables.gc_orders.push(waitingOrder(25 * HOUR))
    tilopay.transactions = [approved(NUMBER)]
  }

  it('abandons the 25 oldest, and not the order it did not look at', async () => {
    twentyFiveUnpaidAndOnePaid()

    const cron = await runCron()

    expect(tilopay.asked).toHaveLength(25)
    expect(tilopay.asked).not.toContain(NUMBER)
    expect(cron.summary).toMatchObject({ paymentsChecked: 25, abandoned: 25 })
    expect(order().status).toBe('pending')
  })

  it('looks at that order on the next run, and finishes it', async () => {
    twentyFiveUnpaidAndOnePaid()
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentsRecovered: 1, abandoned: 0 })
    expect(world.giftCardSales).toHaveLength(1)
  })

  it('looks at the oldest first, wherever they come in the table', async () => {
    seedShop(waitingOrder(25 * HOUR))
    for (let n = 1; n <= 25; n++) {
      world.tables.gc_orders.push(waitingOrder(26 * HOUR + n * MINUTE, { id: `u${n}`, order_number: `GC261203-U${n}` }))
    }

    await runCron()

    expect(tilopay.asked).toHaveLength(25)
    expect(tilopay.asked).not.toContain(NUMBER)
    expect(tilopay.asked[0]).toBe('GC261203-U25')
  })
})

describe('the last look before a day-old shop order is abandoned, when the order could not be read', () => {
  it('does not abandon a charged order whose row was not answered', async () => {
    chargedShopOrder(25 * HOUR)
    world.rowReadsAnswered = { gc_orders: [false] }

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ abandoned: 0, paymentChecksFailed: 1 })
    expect(tilopay.asked).toEqual([])
    expect(logged()).toMatch(/gc1.*could not be read/)
    expect(logged()).toMatch(new RegExp(`not abandoned.*${NUMBER}`))
  })

  it('finishes that order on the next run', async () => {
    chargedShopOrder(25 * HOUR)
    world.rowReadsAnswered = { gc_orders: [false] }
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, abandoned: 0 })
    expect(tilopay.asked).toEqual([NUMBER])
    expect(world.giftCardSales).toHaveLength(1)
  })

  it('abandons it on the next run when Tilopay has no payment for it', async () => {
    chargedShopOrder(25 * HOUR)
    tilopay.transactions = []
    world.rowReadsAnswered = { gc_orders: [false] }
    await runCron()
    expect(order().status).toBe('pending')
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('abandoned')
    expect(cron.summary).toMatchObject({ abandoned: 1 })
  })

  it('still abandons, on the same run, the other day-old orders nobody paid for', async () => {
    chargedShopOrder(25 * HOUR)
    addSecondOrder(24 * HOUR + 30 * MINUTE)
    // The oldest order is looked at first: gc1 is the one that cannot be read.
    world.rowReadsAnswered = { gc_orders: [false] }

    const cron = await runCron()

    expect(order('gc1').status).toBe('pending')
    expect(order('gc2').status).toBe('abandoned')
    expect(cron.summary).toMatchObject({ abandoned: 1 })
  })
})

// Taking a paid order is a guarded write: it changes no row when the redirect
// (or another run) took the order first, and the recovery then stands down.
// A write the database did not answer changes no row either, and is not that.
describe('the gift card cron, when marking a shop order paid was not answered', () => {
  // The first write to the order on the run: Tilopay confirmed the payment, the order is marked paid.
  const markingItPaidIsNotAnswered = () => {
    world.writesTaken = { gc_orders: [false] }
  }

  it('does not abandon the day-old order Tilopay was paid for', async () => {
    chargedShopOrder(25 * HOUR)
    markingItPaidIsNotAnswered()

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ abandoned: 0, paymentChecksFailed: 1 })
    expect(logged()).toMatch(/gc1.*could not be marked as paid/)
    expect(logged()).toMatch(new RegExp(`not abandoned.*${NUMBER}`))
  })

  it('finishes it on the next run', async () => {
    chargedShopOrder(25 * HOUR)
    markingItPaidIsNotAnswered()
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(order().status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, abandoned: 0 })
    expect(world.giftCardSales).toHaveLength(1)
  })

  it('counts the check of a ten-minute-old order as failed, and says which order', async () => {
    chargedShopOrder(10 * MINUTE)
    markingItPaidIsNotAnswered()

    const cron = await runCron()

    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ paymentsChecked: 1, paymentChecksFailed: 1, paymentsRecovered: 0 })
    expect(logged()).toMatch(/gc1.*could not be marked as paid/)
  })
})

// One pass over a list of orders stops when its two minutes are spent, or when
// Tilopay fails to answer twice in a row. The orders it did not get to have
// not had their last look.
describe('the last look before day-old shop orders are abandoned, when the pass stops before it got to an order', () => {
  const THIRD_NUMBER = 'GC261204-G7H8I9'
  /** Three day-old orders Tilopay was paid for; gc3 is the newest, so the last one looked at. */
  const threeChargedOrders = () => {
    chargedShopOrder(25 * HOUR + 2 * MINUTE)
    addSecondOrder(25 * HOUR + MINUTE)
    world.tables.gc_orders.push(waitingOrder(25 * HOUR, { id: 'gc3', order_number: THIRD_NUMBER }))
    tilopay.transactions.push(approved(SECOND_NUMBER, { id: '6590905' }), approved(THIRD_NUMBER, { id: '6590906' }))
  }
  /** Each answer from Tilopay takes 70 seconds: the pass has time for two questions. */
  const tilopayAnswersSlowly = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    tilopay.answersInMs = 70 * 1000
  }

  it('does not abandon the paid order it ran out of time for', async () => {
    threeChargedOrders()
    tilopayAnswersSlowly()

    const cron = await runCron()

    expect(tilopay.asked).toEqual([NUMBER, SECOND_NUMBER])
    expect(order('gc3').status).toBe('pending')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 2, abandoned: 0 })
    expect(logged()).toMatch(new RegExp(`not abandoned.*${THIRD_NUMBER}`))
  })

  it('looks at that order on the next run, and finishes it', async () => {
    threeChargedOrders()
    tilopayAnswersSlowly()
    await runCron()
    tilopay.answersInMs = 0
    tenMinutesLater()

    const cron = await runCron()

    expect(tilopay.asked).toEqual([NUMBER, SECOND_NUMBER, THIRD_NUMBER])
    expect(order('gc3').status).toBe('fulfilled')
    expect(cron.summary).toMatchObject({ paymentsRecovered: 1, abandoned: 0 })
  })

  it('does not abandon the order Tilopay was not asked about once it had failed to answer twice', async () => {
    threeChargedOrders()
    tilopay.down = true

    await runCron()

    expect(tilopay.asked).toEqual([NUMBER, SECOND_NUMBER])
    expect(order('gc3').status).toBe('pending')
    expect(logged()).toMatch(new RegExp(`not abandoned.*${THIRD_NUMBER}`))
  })
})

// Before staff are emailed about a payment Tilopay approved and the site did
// not complete, "staff were told" is written on the order, with a guarded
// write: no row changed means they were told already. A write the database
// did not answer changes no row either: nobody was told, and on the last look
// the order was abandoned all the same.
describe('the gift card cron, when writing down that staff are told about an approved payment was not answered', () => {
  const NOTICE = `Pago aprobado en Tilopay sin pedido completado: ${NUMBER}, $100.00, transacción 6590904`
  /** Tilopay approved $5.00 for the $100 order: for a person to decide. The first write to the order on the run is the note. */
  const approvedForAnotherAmountAndTheNoteIsNotAnswered = (age: number) => {
    chargedShopOrder(age)
    tilopay.transactions = [approved(NUMBER, { amountCents: 500 })]
    world.writesTaken = { gc_orders: [false] }
  }

  it('does not abandon the day-old order with staff never told', async () => {
    approvedForAnotherAmountAndTheNoteIsNotAnswered(25 * HOUR)

    const cron = await runCron()

    expect(cron.sent).toEqual([])
    expect(order().status).toBe('pending')
    expect(cron.summary).toMatchObject({ abandoned: 0, paymentChecksFailed: 1 })
    expect(logged()).toMatch(/gc1.*could not be marked as reported to staff/)
    expect(logged()).toMatch(new RegExp(`not abandoned.*${NUMBER}`))
  })

  it('tells staff on the next run, and abandons it then', async () => {
    approvedForAnotherAmountAndTheNoteIsNotAnswered(25 * HOUR)
    await runCron()
    tenMinutesLater()

    const cron = await runCron()

    expect(cron.sent).toEqual([NOTICE])
    expect(order().status).toBe('abandoned')
    expect(order().fulfillment_error).toContain('Se avisó al equipo')
    expect(cron.summary).toMatchObject({ abandoned: 1, paymentsNeedReview: 1 })
  })

  it('counts the check of a ten-minute-old order as failed, and tells staff on the next run', async () => {
    approvedForAnotherAmountAndTheNoteIsNotAnswered(10 * MINUTE)

    const first = await runCron()
    tenMinutesLater()
    const second = await runCron()

    expect(first.sent).toEqual([])
    expect(first.summary).toMatchObject({ paymentChecksFailed: 1, paymentsNeedReview: 0 })
    expect(logged()).toMatch(/gc1.*could not be marked as reported to staff/)
    expect(second.sent).toEqual([NOTICE])
    expect(second.summary).toMatchObject({ paymentsNeedReview: 1 })
  })
})
