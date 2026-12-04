import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { listedOrder, resetWorld, seedServiceOrder, world } from '@/lib/testing/orderPipelineWorld'

// A write to an order that the database did not take. Supabase answers
// `{ error }` instead of throwing, and a write that was not answered changed
// nothing: what the run had just done outside the database (an appointment
// booked, a hold captured, a sale posted) is then written nowhere, and the
// next run of the order goes by what the database says.
//
// The real callback and pipeline against an in-memory database. Only what
// leaves the process is replaced: see lib/testing/orderPipelineWorld.ts.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

// Tilopay, which captures a hold once: asked to capture it again, it refuses.
const tilopay = vi.hoisted(() => ({ holdCaptured: false }))
vi.mock('@/lib/payments/tilopay', async () => {
  const { tilopayModule } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...tilopayModule,
    captureTilopayPayment: async () => {
      const answer = await tilopayModule.captureTilopayPayment()
      if (!answer.ok) return answer
      if (tilopay.holdCaptured) return { ok: false, raw: { error: 'the hold was already captured' } }
      tilopay.holdCaptured = true
      return answer
    },
  }
})

// Mindbody, which keeps the sales it posts (the look for an already-posted
// sale finds them) and what each one was for.
type Cart = {
  test?: boolean
  clientId: string
  items: Array<{ appointmentIds?: number[] }>
  payments: Array<{ amount: number }>
}
const mindbody = vi.hoisted(() => ({ sold: [] as Cart[] }))
vi.mock('@/lib/booking/mindbody', async () => {
  const { mindbodyModule, world: w } = await import('@/lib/testing/orderPipelineWorld')
  return {
    ...mindbodyModule,
    checkoutShoppingCart: async (cart: Cart) => {
      const answer = await mindbodyModule.checkoutShoppingCart(cart)
      if (!cart.test) {
        mindbody.sold.push(cart)
        w.mindbodySales.push({
          Id: 9001,
          // The spa's local time, with no zone, as Mindbody keeps it.
          SaleDateTime: new Date().toLocaleString('sv-SE', { timeZone: 'America/Panama' }).replace(' ', 'T'),
          ClientId: String(cart.clientId),
          Payments: cart.payments.map((p) => ({ Amount: p.amount })),
        })
      }
      return answer
    },
  }
})

// `after` only runs inside a request Next is serving. Here it keeps the work,
// so a test can look at the response first and run the rest when it chooses.
const afterTasks = vi.hoisted(() => [] as Array<() => unknown>)
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    afterTasks.push(task)
  },
}))

import { runPaidOrderPipeline } from './pipeline'
import { captureUnconfirmed, holdNotReleased } from './paidStatus'
import { stuckOrders } from './stuckOrders'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { GET as checkoutCallback } from '@/app/api/checkout/callback/route'

type Table = 'orders' | 'order_items' | 'order_payments'
/** From now on, the `nth` write (and any other named) to this table is not taken. */
const lost = (table: Table, ...nth: number[]) => {
  world.writesTaken[table] = Array.from({ length: Math.max(...nth) }, (_, i) => !nth.includes(i + 1))
}

// The spa's calendar at the time the buyer chose: how many therapists are
// free. Each booking takes one, and the buyer's own appointment counts.
const calendar = vi.hoisted(() => ({ therapistsFree: 1, appointments: 0 }))
const bookingRoute = async () => {
  world.calls.push('book')
  if (calendar.appointments >= calendar.therapistsFree) {
    return Response.json({ success: false, timeUnavailable: true }, { status: 409 })
  }
  const id = 501 + calendar.appointments++
  return Response.json({ success: true, appointments: [{ Id: id }], confirmationNumber: `MB-${id}` })
}
/** The time was taken by someone else while the buyer paid. */
const timeTaken = () => {
  calendar.therapistsFree = 0
}

/** The run, answered with what it returned or with what it threw. */
const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example').then((outcome) => outcome, (e: unknown) => e)
const order = () => world.tables.orders[0]
const line = () => world.tables.order_items[0]
const cardPayment = () => world.tables.order_payments[0]
const asked = (what: string) => world.calls.filter((c) => c === what).length
/** The orders the cron would run again, were nothing to touch them from now on. */
const cronWouldResume = async () =>
  (await stuckOrders(fakeSupabase(world.tables) as never, '2999-01-01T00:00:00.000Z'))
    .filter((o) => o.failure_code !== 'capture_failed')
    .map((o) => o.id)

const BOOKED_AT = '2026-12-02T20:31:00.000Z'
const CHARGED_AT = '2026-12-02T20:31:05.000Z'
/** A $100 massage; the buyer is still on the payment page. */
const treatmentBeingPaid = () => seedServiceOrder()
/** The same once its card was authorized: the hold is on the card, nothing is booked or charged yet. */
const authorizedTreatment = () =>
  seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242' })
/** The same once it is booked and charged, with its sale still to post. */
const chargedTreatment = () =>
  seedServiceOrder(
    { status: 'captured', booked_at: BOOKED_AT, captured_at: CHARGED_AT },
    { status: 'captured', tilopay_tpt: '6590905', tilopay_method: '||Visa|4242' }
  )

/** Tilopay sends the buyer back approved. Answers the response, or what the route threw. */
const comeBack = (redirect: Record<string, string> = {}) => {
  const url = new URL('https://mimosa.example/api/checkout/callback')
  const query = {
    order: 'MO-0004AB', code: '1', tpt: '6590905', auth: '123456', brand: 'Visa', 'last-digits': '4242',
    OrderHash: 'signed-by-tilopay', returnData: Buffer.from('o1').toString('base64url'), ...redirect,
  }
  for (const [name, value] of Object.entries(query)) if (value) url.searchParams.set(name, value)
  return checkoutCallback(new NextRequest(url)).then((res) => res, (e: unknown) => e)
}
const afterTheResponse = async () => {
  for (const task of afterTasks.splice(0)) await task()
}
/** The page the route sent the buyer to, when it answered at all. */
const sentTo = (answer: unknown) => (answer instanceof Response ? answer.headers.get('location') : null)
/** For an order that is not charged yet it says "we are confirming your payment". */
const THANK_YOU_PAGE = /\/es\/checkout\/gracias\?o=MO-0004AB/

// Which write is which. A buyer back from paying for a treatment: the callback
// claims the order and records the payment, then the run books and captures.
const CALLBACK = {
  orders: { CLAIM: 1, BOOKED: 2, CHARGED: 3 },
  order_payments: { CHARGED: 3 },
}
// A run of an order whose card was authorized, with nothing done yet.
const RUN = {
  orders: { BOOKED: 1, FAILURE: 2 },
  order_payments: { CHARGED: 1 },
}
// A run of an order that is booked and charged, with its sale still to post.
const SALE = { orders: { ATTEMPT_COUNTED: 2, SOLD: 3 } }

let errors: ReturnType<typeof vi.spyOn>
let log: ReturnType<typeof vi.spyOn>
const logged = () => errors.mock.calls.map((line: unknown[]) => line.join(' ')).join('\n')

beforeEach(() => {
  resetWorld()
  afterTasks.length = 0
  tilopay.holdCaptured = false
  mindbody.sold = []
  calendar.therapistsFree = 1
  calendar.appointments = 0
  vi.stubGlobal('fetch', bookingRoute)
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  errors.mockRestore()
  log.mockRestore()
})

// The appointment is written in two places: its ids on the order's line, and
// "booked" on the order. The callback answers the buyer once the card is
// charged and runs the order again for the rest, so an order that does not say
// "booked" is booked again within the same request.
describe('a treatment that was booked, when the order could not be marked as booked', () => {
  it('is not booked a second time', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.BOOKED)

    await comeBack()
    await afterTheResponse()

    expect(asked('book')).toBe(1)
    expect(calendar.appointments).toBe(1)
  })

  // The second booking finds the time taken, by the buyer's own appointment.
  it('is not cancelled as "time taken" after its card was charged', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.BOOKED)

    await comeBack()
    await afterTheResponse()

    expect(cardPayment().status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, failure_code: null })
    expect(mindbody.sold.map((sale) => sale.items[0].appointmentIds)).toEqual([[501]])
  })

  it('says it is booked from then on', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.BOOKED)

    await comeBack()

    expect(order().booked_at).toBeTruthy()
  })

  it('is not given a second appointment with another therapist', async () => {
    calendar.therapistsFree = 2
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.BOOKED)

    await comeBack()
    await afterTheResponse()

    expect(calendar.appointments).toBe(1)
    expect(order().status).toBe('fulfilled')
  })
})

describe('a treatment that was booked, when neither the line nor the order could be written', () => {
  const bookedAndNotWritten = async () => {
    treatmentBeingPaid()
    lost('order_items', 1)
    lost('orders', CALLBACK.orders.BOOKED)
    const answer = await comeBack()
    await afterTheResponse()
    return answer
  }

  // Nothing says it is booked, so the next run books it again. Charged first,
  // that run then cancels a paid order, or leaves the buyer two appointments.
  it('is not charged: the hold stays on the card', async () => {
    await bookedAndNotWritten()

    expect(asked('tilopay:capture')).toBe(0)
    expect(cardPayment().status).toBe('authorized')
    expect(order()).toMatchObject({ status: 'authorized', captured_at: null })
  })

  // What the callback does for any run that stops before the charge.
  it('leaves the buyer on the thank-you page, which says the payment is being confirmed', async () => {
    const answer = await bookedAndNotWritten()

    expect(sentTo(answer)).toMatch(THANK_YOU_PAGE)
    expect(logged()).toMatch(/MO-0004AB was booked and that could not be written/)
  })

  it('raises an alarm that names the order and the appointment', async () => {
    await bookedAndNotWritten()

    expect(logged()).toMatch(/ALARM: .*MO-0004AB.*501/)
  })

  // Not closed. Nothing in the database says it is booked, so the next run
  // (the cron's) books it again. The alarm is what tells staff before then.
  it('is booked again by the next run, which finds the time taken by its own appointment and releases the hold', async () => {
    await bookedAndNotWritten()

    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })

    expect(asked('book')).toBe(2)
    expect(calendar.appointments).toBe(1)
    expect(order()).toMatchObject({ status: 'cancelled', failure_code: 'slot_lost_voided' })
    expect(cardPayment().status).toBe('voided')
  })

  it('is given a second appointment by the next run when another therapist is free, and charged once', async () => {
    calendar.therapistsFree = 2
    await bookedAndNotWritten()

    expect(await run()).toEqual({ ok: true })

    expect(calendar.appointments).toBe(2)
    expect(asked('tilopay:capture')).toBe(1)
    expect(mindbody.sold.map((sale) => sale.items[0].appointmentIds)).toEqual([[502]])
  })
})

describe('a treatment whose hold was captured, when neither its card row nor the order could be marked as charged', () => {
  const chargedAndNotWritten = async () => {
    treatmentBeingPaid()
    lost('order_payments', CALLBACK.order_payments.CHARGED)
    lost('orders', CALLBACK.orders.CHARGED)
    const answer = await comeBack()
    await afterTheResponse()
    return answer
  }

  // The callback runs the order again as soon as it has answered. Nothing says
  // the hold was captured, so that run captured it again: Tilopay refused, and
  // an order charged a second earlier said "capture failed".
  it('is not captured a second time in the same request', async () => {
    await chargedAndNotWritten()

    expect(asked('tilopay:capture')).toBe(1)
    expect(order().failure_code).toBeNull()
    expect(cardPayment().status).toBe('authorized')
  })

  it('raises an alarm that says the card was charged', async () => {
    const answer = await chargedAndNotWritten()

    expect(logged()).toMatch(/ALARM: .*MO-0004AB.*charged/)
    expect(sentTo(answer)).toMatch(THANK_YOU_PAGE)
  })

  // Not closed. Nothing in the database says the hold was captured, so the
  // next run (the cron's) asks Tilopay again and is refused. The order then
  // says "capture failed" until staff confirm the charge ("Ya está cobrado").
  it('says "capture failed" after the next run, and waits for a person to confirm the charge', async () => {
    await chargedAndNotWritten()

    expect(await run()).toEqual({ ok: false, reason: 'capture_failed' })

    expect(asked('tilopay:capture')).toBe(2)
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null })
    expect(captureUnconfirmed(listedOrder())).toBe(true)
    expect(await cronWouldResume()).toEqual([])
  })
})

// One record of the charge is enough for the next run: the card row, or the
// order's own date.
describe('a treatment whose hold was captured, when one of the two records of the charge was lost', () => {
  it('is not captured again when only its card row was not marked', async () => {
    authorizedTreatment()
    lost('order_payments', RUN.order_payments.CHARGED)

    expect(await run()).toEqual({ ok: true })

    expect(asked('tilopay:capture')).toBe(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })

  it('is not captured again when only the order was not marked', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.CHARGED)

    await comeBack()
    await afterTheResponse()

    expect(asked('tilopay:capture')).toBe(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
    expect(order().captured_at).toBeTruthy()
  })
})

// Posting a sale has no deduplication at Mindbody. What makes the next run
// look for a sale before it posts again is the count of attempts, written
// before the sale is posted.
describe('a treatment whose sale was posted, when the order could not be given its sale number', () => {
  it('is found in Mindbody by the next run and not posted again', async () => {
    chargedTreatment()
    lost('orders', SALE.orders.SOLD)
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(mindbody.sold).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })

  it('is not posted a second time when the attempt could not be counted either', async () => {
    chargedTreatment()
    lost('orders', SALE.orders.ATTEMPT_COUNTED, SALE.orders.SOLD)
    await run()

    await run()

    expect(mindbody.sold).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })
})

// The time was taken while the buyer paid. The order is cancelled, and its
// label ("slot lost") is what the admin list goes by to show a hold that
// Tilopay did not release. They were two writes: with the second one lost the
// order was cancelled with no label, and the hold left on the card showed
// nowhere.
describe('a treatment whose time was taken, and whose hold Tilopay did not release', () => {
  const timeTakenAndHoldKept = () => {
    timeTaken()
    authorizedTreatment()
    world.tilopayRefuses = true
  }

  it.each([1, 2])('is cancelled and labelled together, or neither, when write %i to the order is lost', async (nth) => {
    timeTakenAndHoldKept()
    lost('orders', nth)

    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })

    const cancelled = order().status === 'cancelled'
    expect([cancelled, order().failure_code]).toEqual(cancelled ? [true, 'slot_lost_voided'] : [false, null])
  })

  it('shows in the admin list as a hold to release', async () => {
    timeTakenAndHoldKept()
    lost('orders', 2)

    await run()

    expect(order().status).toBe('cancelled')
    expect(order().failure_detail).toMatch(/Tilopay did not release the hold/)
    expect(holdNotReleased(listedOrder())).toBe(true)
  })

  // The one write that cancels it is lost: the order is as it was, and the
  // next run finds the time taken again and cancels it then.
  it('is cancelled by the next run when its cancellation was lost', async () => {
    timeTakenAndHoldKept()
    lost('orders', 1)
    await run()
    expect(order().status).toBe('authorized')

    expect(await run()).toEqual({ ok: false, reason: 'slot_lost' })

    expect(order()).toMatchObject({ status: 'cancelled', failure_code: 'slot_lost_voided' })
    expect(holdNotReleased(listedOrder())).toBe(true)
  })
})

// The buyer is back from the payment page with an approval. Taking the order
// ("claiming" it) is one guarded write, and no row coming back was read as
// "another request took it first". A claim the database did not answer brings
// no row back either, and then nothing took the order: nothing is booked,
// charged or issued. The buyer is where the callback leaves anyone whose order
// is not charged yet (the thank-you page, "we are confirming your payment"),
// and the cron's payment check asks Tilopay about the order. It used to
// happen without a word in the log.
describe('a paid order the callback could not claim', () => {
  it('is left as it was, with the buyer on the page that says the payment is being confirmed', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.CLAIM)

    const answer = await comeBack()
    await afterTheResponse()

    expect(sentTo(answer)).toMatch(THANK_YOU_PAGE)
    expect(world.calls).toEqual([])
    expect(order().status).toBe('totals_verified')
    expect(cardPayment().status).toBe('pending')
  })

  it('is named in the log, with what the database answered', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.CLAIM)

    await comeBack()

    expect(logged()).toMatch(/MO-0004AB could not be claimed.*the database did not take the write/)
  })

  it('is booked and captured when the buyer loads the page again', async () => {
    treatmentBeingPaid()
    lost('orders', CALLBACK.orders.CLAIM)
    await comeBack()

    const answer = await comeBack()

    expect(sentTo(answer)).toMatch(THANK_YOU_PAGE)
    expect(world.calls).toEqual(['book', 'tilopay:capture'])
    expect(order().status).toBe('captured')
  })

  // Another request took it first (the page loaded twice): that is an answer.
  it('says nothing in the log when the order was already claimed', async () => {
    treatmentBeingPaid()
    await comeBack()
    world.tables.orders[0].status = 'authorized' // as it is while the first request is still booking

    expect(sentTo(await comeBack())).toMatch(THANK_YOU_PAGE)

    expect(logged()).toBe('')
  })
})

// A failure the run could not write on the order. The cron leaves an order
// that says "capture failed" to a person; one that does not say so, it runs
// again. Not closed: stopping the run does not write the failure. What
// follows is what the order then goes through.
describe('a capture Tilopay did not answer, when "capture failed" could not be written on the order', () => {
  const unansweredAndNotWritten = async () => {
    authorizedTreatment()
    world.tilopayUnanswered = 'no_answer'
    lost('orders', RUN.orders.FAILURE)
    await run()
    world.tilopayUnanswered = null
  }

  it('is named in the log', async () => {
    await unansweredAndNotWritten()

    expect(logged()).toMatch(/order o1: a write was not taken \(failure_code, failure_detail\)/)
  })

  it('is run again by the cron instead of waiting for a person', async () => {
    await unansweredAndNotWritten()

    expect(order()).toMatchObject({ status: 'booked', failure_code: null })
    expect(await cronWouldResume()).toEqual(['o1'])
  })

  it('then says "capture failed" and waits for a person, when Tilopay had captured the hold', async () => {
    await unansweredAndNotWritten()
    tilopay.holdCaptured = true

    expect(await run()).toEqual({ ok: false, reason: 'capture_failed' })

    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null })
    expect(await cronWouldResume()).toEqual([])
  })

  it('is charged, once, and finished when Tilopay had not', async () => {
    await unansweredAndNotWritten()

    expect(await run()).toEqual({ ok: true })

    expect(asked('book')).toBe(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })
})

// The appointment's ids are what attaches the Mindbody sale to the appointment.
// They come back from the booking once, so a line that could not be given them
// never has them. Not closed: nothing in the order can be stopped to bring
// them back. It is raised, so that staff can attach the sale by hand.
describe('a treatment that was booked, when only its line could not be given the appointment', () => {
  it('has its sale posted without the appointment, and raises an alarm that names both', async () => {
    authorizedTreatment()
    lost('order_items', 1)

    expect(await run()).toEqual({ ok: true })

    expect(line().mindbody_appointment_ids).toBeNull()
    expect(mindbody.sold.map((sale) => sale.items[0].appointmentIds)).toEqual([[]])
    expect(logged()).toMatch(/ALARM: .*MO-0004AB.*501/)
  })
})
