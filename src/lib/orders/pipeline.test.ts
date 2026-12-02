import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { bookRoute, seedGiftCardOrder, seedServiceOrder, world } from '@/lib/testing/orderPipelineWorld'

// The real pipeline against an in-memory database. Only what leaves the
// process is replaced: see lib/testing/orderPipelineWorld.ts.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/giftshop/fulfillment', async () => (await import('@/lib/testing/orderPipelineWorld')).fulfillmentModule)
vi.mock('@/lib/orders/orderReceipt', async () => (await import('@/lib/testing/orderPipelineWorld')).orderReceiptModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)

import { runPaidOrderPipeline } from './pipeline'
import { recoverOrderPayment, type RecoveryServices } from './paymentRecovery'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'

const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example')
const order = () => world.tables.orders[0]

beforeEach(() => {
  world.calls = []
  vi.stubGlobal('fetch', bookRoute)
})
afterEach(() => vi.unstubAllGlobals())

describe('runPaidOrderPipeline on an order nobody paid for', () => {
  it('does not issue the gift card of an order whose card was declined', async () => {
    seedGiftCardOrder({ status: 'totals_verified', failure_code: 'auth_declined' }, { status: 'failed' })

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(world.tables.gc_orders).toEqual([])
    expect(order()).toMatchObject({ status: 'totals_verified', failure_code: 'auth_declined', captured_at: null })
    expect(outcome).toEqual({ ok: false, reason: 'not_paid' })
  })

  it.each(['draft', 'totals_verified', 'expired', 'cancelled', 'refunded'])(
    'leaves a gift-card order in status %s as it is',
    async (status) => {
      seedGiftCardOrder({ status })

      expect(await run()).toEqual({ ok: false, reason: 'not_paid' })

      expect(world.calls).toEqual([])
      expect(world.tables.gc_orders).toEqual([])
      expect(order().status).toBe(status)
    }
  )

  it('does not book or post a service order whose slot was lost and whose hold was released', async () => {
    seedServiceOrder({ status: 'cancelled', failure_code: 'slot_lost_voided' }, { status: 'voided' })

    const outcome = await run()

    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'cancelled', booked_at: null, captured_at: null, mindbody_sale_id: null })
    expect(outcome).toEqual({ ok: false, reason: 'not_paid' })
  })
})

describe('runPaidOrderPipeline on a paid order', () => {
  const paidGiftCardOrder = () =>
    seedGiftCardOrder(
      { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z' },
      { status: 'captured', tilopay_tpt: '6590904' }
    )

  it('issues the gift card of an order whose card was charged', async () => {
    paidGiftCardOrder()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['invoice', 'giftcard:issue MO-0004AB-G1', 'receipt'])
    expect(world.tables.gc_orders).toHaveLength(1)
    expect(world.tables.gc_orders[0]).toMatchObject({
      order_number: 'MO-0004AB-G1', status: 'fulfilled', paid_at: '2026-12-02T20:31:00.000Z', tilopay_tpt: '6590904',
    })
    expect(order().status).toBe('fulfilled')
  })

  it('issues nothing twice when a finished order is run again', async () => {
    paidGiftCardOrder()
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(world.calls.filter((c) => c.startsWith('giftcard:issue'))).toEqual(['giftcard:issue MO-0004AB-G1'])
    expect(world.tables.gc_orders).toHaveLength(1)
    expect(order().status).toBe('fulfilled')
  })

  it('books, captures and posts a service order whose card was authorized', async () => {
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

    expect(await run()).toEqual({ ok: true })

    expect(world.calls).toEqual(['book', 'tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
    expect(order().booked_at).toBeTruthy()
    expect(order().captured_at).toBeTruthy()
  })
})

describe('payment recovery, which claims the order before it runs the pipeline', () => {
  it('finishes an unpaid-looking order once Tilopay itself confirms the charge', async () => {
    seedGiftCardOrder({ status: 'totals_verified' }, { status: 'pending' })
    const services: RecoveryServices = {
      consult: async () => ({
        ok: true,
        transactions: [{
          id: '6590904', orderNumber: 'ABCDEFGHI-MO-0004AB', amountCents: 10000, currency: 'USD', code: '1',
          description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
          environment: 'Production', type: 'Payment', date: '2026-12-02 14:31:14',
        }],
      }),
      notify: async () => true,
      sleep: async () => {},
      runPipeline: (orderId) => runPaidOrderPipeline(orderId, 'https://mimosa.example'),
      fulfill: async () => {},
      tenderFor: () => 'Visa/MC Web',
      siteUrl: 'https://mimosa.example',
      now: () => new Date('2026-12-02T20:45:00.000Z'),
    }

    const outcome = await recoverOrderPayment(fakeSupabase(world.tables), 'o1', services)

    expect(outcome).toMatchObject({ result: 'completed', transactionId: '6590904' })
    expect(world.calls).toContain('giftcard:issue MO-0004AB-G1')
    expect(world.tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904' })
    expect(order().status).toBe('fulfilled')
  })
})
