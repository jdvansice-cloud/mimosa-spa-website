import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import type { RecoveryServices } from '@/lib/orders/paymentRecovery'
import type { TilopayConsultResult } from '@/lib/payments/tilopay'

// A redirect whose signature does not validate: what MO-0003FD looked like on
// 2026-12-02 (charged at Tilopay, rejected here), and also what anyone can
// send to this public URL with an order number.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  hashValid: false,
  consult: null as unknown,
  consulted: [] as string[],
  emails: [] as Array<{ subject: string; html: string }>,
  pipelineRuns: [] as string[],
  now: new Date('2026-12-02T20:45:00.000Z'),
  // Work the route left for after its response (next/server `after`).
  afterTasks: [] as Array<() => unknown>,
  // What booking and capturing answers for an order with a service.
  chargeOutcome: { ok: true } as { ok: true } | { ok: false; reason: string },
  finishingThrows: false,
  // The card payment's row as it was when the booking was asked for.
  paymentWhenBooking: null as Record<string, unknown> | null,
}))

// `after` only runs inside a request Next is serving. Here it keeps the work,
// so a test can look at the response first and run the rest when it chooses.
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    state.afterTasks.push(task)
  },
}))

vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))
vi.mock('@/lib/payments/tilopay', () => ({ verifyTilopayHash: () => state.hashValid }))
vi.mock('@/lib/orders/pipeline', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  const db = () => fake(state.tables as FakeTables)
  return {
    ordersAdminClient: db,
    loadOrder: async (_: unknown, id: string) => {
      const order = state.tables.orders.find((o) => o.id === id)
      if (!order) return null
      return {
        order: { ...order },
        items: state.tables.order_items.filter((i) => i.order_id === id),
        payments: state.tables.order_payments.filter((p) => p.order_id === id),
      }
    },
    runPaidOrderPipeline: async (id: string, _origin: string, opts?: { stopOnceCharged?: boolean }) => {
      const order = state.tables.orders.find((o) => o.id === id)!
      if (opts?.stopOnceCharged) {
        state.pipelineRuns.push(`${id} until charged`)
        state.paymentWhenBooking = { ...state.tables.order_payments.find((p) => p.order_id === id)! }
        if (state.chargeOutcome.ok) order.status = 'captured'
        return state.chargeOutcome
      }
      state.pipelineRuns.push(id)
      if (state.finishingThrows) throw new Error('Mindbody API error: 500')
      order.status = 'fulfilled'
      return { ok: true }
    },
  }
})
vi.mock('@/lib/orders/paymentRecoveryServices', () => ({
  recoveryServices: (): RecoveryServices => ({
    consult: async (orderNumber) => {
      state.consulted.push(orderNumber)
      return state.consult as TilopayConsultResult
    },
    notify: async (email) => {
      state.emails.push(email)
      return true
    },
    sleep: async () => {},
    runPipeline: async (id) => {
      state.pipelineRuns.push(id)
      state.tables.orders.find((o) => o.id === id)!.status = 'fulfilled'
    },
    fulfill: async () => {},
    tenderFor: () => 'Visa/MC Web',
    siteUrl: 'https://mimosa.example',
    now: () => state.now,
  }),
}))

import { GET, maxDuration } from './route'
import { QUIET_BEFORE_RESUME_MS } from '@/lib/orders/stuckOrders'

const approvedAtTilopay: TilopayConsultResult = {
  ok: true,
  transactions: [{
    id: '6590904', orderNumber: 'ABCDEFGHI-MO-0003FD', amountCents: 100000, currency: 'USD', code: '1',
    description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
    environment: 'Production', type: 'Payment', date: '2026-12-02 14:31:14',
  }],
}
const nothingAtTilopay: TilopayConsultResult = { ok: true, transactions: [] }

const seed = (order: Record<string, unknown> = {}, payment: Record<string, unknown> = {}) => {
  state.tables = {
    orders: [{
      id: 'o1', order_number: 'MO-0003FD', status: 'totals_verified', failure_code: null, failure_detail: null,
      buyer_name: 'Ana Pérez', buyer_email: 'ana@example.com', buyer_phone: null, locale: 'es', total_cents: 100000,
      created_at: '2026-12-02T20:30:28.000Z', updated_at: '2026-12-02T20:30:28.000Z', ...order,
    }],
    order_items: [{ id: 'i1', order_id: 'o1', item_type: 'gift_card', sort_order: 0, total_cents: 100000 }],
    order_payments: [{
      id: 'p1', order_id: 'o1', kind: 'tilopay', amount_cents: 100000, status: 'pending',
      tilopay_tpt: null, tilopay_auth: null, tilopay_method: null, ...payment,
    }],
  }
}

const hit = (params: Record<string, string>) => {
  const url = new URL('https://mimosa.example/api/checkout/callback')
  for (const [k, v] of Object.entries({ order: 'MO-0003FD', OrderHash: 'not-a-valid-hash', tpt: '6590904', ...params })) {
    url.searchParams.set(k, v)
  }
  return GET(new NextRequest(url))
}
const location = (res: Response) => res.headers.get('location') ?? ''
/** Runs what the route left for after its response, as Next does once the response is out. */
const afterTheResponse = async () => {
  for (const task of state.afterTasks.splice(0)) await task()
}

beforeEach(() => {
  seed()
  state.hashValid = false
  state.consult = approvedAtTilopay
  state.consulted = []
  state.emails = []
  state.pipelineRuns = []
  state.now = new Date('2026-12-02T20:45:00.000Z')
  state.afterTasks = []
  state.chargeOutcome = { ok: true }
  state.paymentWhenBooking = null
  state.finishingThrows = false
  // Make sure nothing below is checking the test double instead of the route.
  expect(fakeSupabase).toBeTypeOf('function')
})

describe('GET /api/checkout/callback with a signature that does not validate', () => {
  it('asks Tilopay itself, completes the order it confirms and tells staff', async () => {
    const res = await hit({ code: '1', auth: '123456', brand: 'Visa', 'last-digits': '4242' })

    expect(state.consulted).toEqual(['MO-0003FD'])
    expect(state.pipelineRuns).toEqual(['o1'])
    expect(state.tables.orders[0].status).toBe('fulfilled')
    expect(state.tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904', tilopay_method: '||Visa|4242' })
    expect(state.emails.map((e) => e.subject)).toEqual([
      'Pedido completado tras verificar el pago en Tilopay: MO-0003FD, $1,000.00, transacción 6590904',
    ])
    expect(res.status).toBe(303)
    expect(location(res)).toBe('https://mimosa.example/es/checkout/error?o=MO-0003FD&reason=verifying')
  })

  it('never hands out the signed thank-you link or buyer data on an unverified redirect', async () => {
    const res = await hit({ code: '1' })
    expect(location(res)).not.toContain('gracias')
    expect(location(res)).not.toContain('k=')
    expect(location(res)).not.toContain('ana')
  })

  it('does nothing to the order, and sends no email, when Tilopay has no approved payment', async () => {
    state.consult = nothingAtTilopay
    const res = await hit({ code: '1' })

    expect(state.consulted).toEqual(['MO-0003FD'])
    expect(state.tables.orders[0].status).toBe('totals_verified')
    expect(state.tables.order_payments[0].status).toBe('pending')
    expect(state.pipelineRuns).toEqual([])
    expect(state.emails).toEqual([])
    // Same page as when Tilopay does confirm: the URL tells a caller nothing.
    expect(location(res)).toBe('https://mimosa.example/es/checkout/error?o=MO-0003FD&reason=verifying')
  })

  it('asks Tilopay at most once per order every 30 seconds, however often the URL is called', async () => {
    state.consult = nothingAtTilopay
    await hit({ code: '1' })
    await hit({ code: '1' })
    await hit({ code: '1' })
    expect(state.consulted).toEqual(['MO-0003FD'])

    state.now = new Date(state.now.getTime() + 31_000)
    await hit({ code: '1' })
    expect(state.consulted).toEqual(['MO-0003FD', 'MO-0003FD'])
  })

  it('does not ask Tilopay when the redirect does not claim an approval', async () => {
    const res = await hit({ code: '5', description: 'declined' })
    expect(state.consulted).toEqual([])
    expect(state.tables.orders[0]).toMatchObject({ status: 'totals_verified', failure_code: null })
    expect(state.tables.order_payments[0].status).toBe('pending') // an unverified "declined" changes nothing either
    expect(location(res)).toBe('https://mimosa.example/es/checkout/error?o=MO-0003FD&reason=invalid')
  })

  it('does not ask Tilopay about an order that is already paid, and still shows nothing', async () => {
    seed({ status: 'fulfilled' }, { status: 'captured' })
    const res = await hit({ code: '1' })
    expect(state.consulted).toEqual([])
    expect(location(res)).toBe('https://mimosa.example/es/checkout/error?o=MO-0003FD&reason=invalid')
  })

  it('does not ask Tilopay about an order whose card payment never reached Tilopay', async () => {
    seed({}, { status: 'failed' })
    await hit({ code: '1' })
    expect(state.consulted).toEqual([])
  })
})

describe('GET /api/checkout/callback with a valid signature', () => {
  const approved = () => hit({ code: '1', auth: '123456', brand: 'Visa', 'last-digits': '4242' })
  beforeEach(() => {
    state.hashValid = true
  })

  it('completes the order from the redirect, without asking Tilopay', async () => {
    const res = await approved()
    await afterTheResponse()

    expect(state.consulted).toEqual([])
    expect(state.pipelineRuns).toEqual(['o1'])
    expect(state.tables.orders[0].status).toBe('fulfilled')
    expect(state.tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904' })
    expect(location(res)).toContain('/es/checkout/gracias?o=MO-0003FD&k=')
  })

  // Measured 2026-12-02: 14 s on the payment page for two cards, each further card adding about 4.7 s.
  describe('for a purchase of gift cards', () => {
    it('sends the buyer to the thank-you page before any card is issued', async () => {
      const res = await approved()

      expect(res.status).toBe(303)
      expect(location(res)).toContain('/es/checkout/gracias?o=MO-0003FD&k=')
      expect(state.pipelineRuns).toEqual([])
    })

    it('has the payment on record as captured by then', async () => {
      await approved()

      expect(state.tables.orders[0]).toMatchObject({ status: 'captured' })
      expect(state.tables.orders[0].captured_at).toBeTruthy()
      expect(state.tables.order_payments[0]).toMatchObject({
        status: 'captured', tilopay_tpt: '6590904', tilopay_auth: '123456', tilopay_method: '||Visa|4242',
      })
    })

    it('issues the cards after the response', async () => {
      await approved()
      await afterTheResponse()

      expect(state.pipelineRuns).toEqual(['o1'])
      expect(state.tables.orders[0].status).toBe('fulfilled')
    })

    it('starts the cards once when the redirect is opened again while they are being issued', async () => {
      await approved()
      const again = await approved()
      await afterTheResponse()

      expect(location(again)).toContain('/es/checkout/gracias?o=MO-0003FD&k=')
      expect(state.pipelineRuns).toEqual(['o1'])
    })

    describe('when finishing the order fails after the response', () => {
      let logged: ReturnType<typeof vi.spyOn>
      beforeEach(() => {
        logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      })
      afterEach(() => logged.mockRestore())

      // Nobody is waiting for an answer any more. The order stays paid and
      // unfinished, which is what the orders cron looks for.
      it('logs it and leaves the paid order for the cron', async () => {
        state.finishingThrows = true
        await approved()

        await expect(afterTheResponse()).resolves.toBeUndefined()

        expect(state.tables.orders[0].status).toBe('captured')
        expect(logged.mock.calls.map((c: unknown[]) => c.join(' ')).join('\n')).toMatch(/MO-0003FD.*cron/)
      })
    })
  })

  // The card was only authorized: the appointment is booked first and the hold
  // captured after, and what happens there decides the page the buyer sees.
  describe('for an order with a service', () => {
    beforeEach(() => {
      state.tables.order_items = [{ id: 'i1', order_id: 'o1', item_type: 'service', sort_order: 0, total_cents: 100000 }]
    })

    it('books and captures before it answers, and leaves the rest for after the response', async () => {
      const res = await approved()

      expect(state.pipelineRuns).toEqual(['o1 until charged'])
      expect(location(res)).toContain('/es/checkout/gracias?o=MO-0003FD&k=')

      await afterTheResponse()
      expect(state.pipelineRuns).toEqual(['o1 until charged', 'o1'])
      expect(state.tables.orders[0].status).toBe('fulfilled')
    })

    it('records the card as authorized, not captured, before the booking is attempted', async () => {
      state.chargeOutcome = { ok: false, reason: 'capture_failed' }
      await approved()

      expect(state.paymentWhenBooking).toMatchObject({ status: 'authorized', tilopay_tpt: '6590904' })
      expect(state.tables.orders[0].status).toBe('authorized')
    })

    it.each([
      ['slot_lost', 'slot'],
      ['capture_failed', 'pending'],
    ])('answers %s with the "%s" page and finishes nothing', async (reason, page) => {
      state.chargeOutcome = { ok: false, reason }

      const res = await approved()
      await afterTheResponse()

      expect(location(res)).toBe(`https://mimosa.example/es/checkout/error?o=MO-0003FD&reason=${page}`)
      expect(state.pipelineRuns).toEqual(['o1 until charged'])
    })

    // The booking could not even be tried (not a lost slot). The thank-you page
    // says "confirming" for an order that is not charged; the cron tries again.
    it('does not run the rest when the booking could not be made', async () => {
      state.chargeOutcome = { ok: false, reason: 'posting_failed' }

      const res = await approved()
      await afterTheResponse()

      expect(location(res)).toContain('/es/checkout/gracias?o=MO-0003FD&k=')
      expect(state.pipelineRuns).toEqual(['o1 until charged'])
    })
  })
})

// The orders cron takes a paid, unfinished order once nothing has touched it
// for a while, and runs the same pipeline. Were the run after the response
// still alive then, both would issue the same card. The platform stops this
// route at its time limit, so the limit is what keeps the two apart.
describe('the time this route may run', () => {
  it('ends before the orders cron may take the order it is still finishing', () => {
    expect(maxDuration * 1000).toBeLessThan(QUIET_BEFORE_RESUME_MS)
  })

  it('still leaves ten gift cards, at the 5 s each measured, three times over', () => {
    expect(maxDuration).toBeGreaterThanOrEqual(10 * 5 * 3)
  })
})
