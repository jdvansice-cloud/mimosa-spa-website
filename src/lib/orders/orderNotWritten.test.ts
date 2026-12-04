import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, seedServiceOrder, world } from '@/lib/testing/orderPipelineWorld'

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

const order = () => world.tables.orders[0]
const cardPayment = () => world.tables.order_payments[0]
const asked = (what: string) => world.calls.filter((c) => c === what).length

/** A $100 massage; the buyer is still on the payment page. */
const treatmentBeingPaid = () => seedServiceOrder()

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

// Which write is which. A buyer back from paying for a treatment: the callback
// claims the order and records the payment, then the run books and captures.
const CALLBACK = {
  orders: { BOOKED: 2 },
}

let errors: ReturnType<typeof vi.spyOn>
let log: ReturnType<typeof vi.spyOn>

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
