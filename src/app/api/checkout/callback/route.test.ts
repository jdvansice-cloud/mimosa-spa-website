import { describe, it, expect, vi, beforeEach } from 'vitest'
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
    runPaidOrderPipeline: async (id: string) => {
      state.pipelineRuns.push(id)
      state.tables.orders.find((o) => o.id === id)!.status = 'fulfilled'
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

import { GET } from './route'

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

beforeEach(() => {
  seed()
  state.hashValid = false
  state.consult = approvedAtTilopay
  state.consulted = []
  state.emails = []
  state.pipelineRuns = []
  state.now = new Date('2026-12-02T20:45:00.000Z')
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
  it('still completes the order from the redirect, without asking Tilopay', async () => {
    state.hashValid = true
    const res = await hit({ code: '1', auth: '123456', brand: 'Visa' })
    expect(state.consulted).toEqual([])
    expect(state.pipelineRuns).toEqual(['o1'])
    expect(state.tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904' })
    expect(location(res)).toContain('/es/checkout/gracias?o=MO-0003FD&k=')
  })
})
