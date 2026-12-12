import { describe, it, expect } from 'vitest'
import {
  recoverOrderPayment,
  recoverGiftCardOrderPayment,
  pendingOrderIds,
  withPendingCardPayment,
  pendingGiftCardOrderIds,
  claimCallbackCheck,
  recoverPendingPayments,
  type RecoveryOutcome,
  type RecoveryServices,
} from './paymentRecovery'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import type { TilopayConsultResult, TilopayTransaction } from '@/lib/payments/tilopay'

const NOW = new Date('2026-12-02T20:45:00.000Z')
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()

const tx = (over: Partial<TilopayTransaction> = {}): TilopayTransaction => ({
  id: '6590904',
  orderNumber: 'ABCDEFGHI-MO-0003FD',
  amountCents: 100000,
  currency: 'USD',
  code: '1',
  description: 'Transaccion aprobada',
  auth: '123456',
  capture: 'Capture',
  cardPrefix: null,
  last4: null,
  environment: 'Production',
  type: 'Payment',
  date: '2026-12-02 14:31:14',
  email: 'buyer@example.com',
  ...over,
})

/** The MO-0003FD situation: a $1,000 gift card, charged at Tilopay, order still unpaid on the site. */
const bagTables = (over: { order?: Record<string, unknown>; payment?: Record<string, unknown>; itemType?: string } = {}): FakeTables => ({
  orders: [{
    id: 'o1', order_number: 'MO-0003FD', status: 'totals_verified', failure_code: null, failure_detail: null,
    buyer_name: 'Ana Pérez', buyer_email: 'ana@example.com', buyer_phone: '50760001234', locale: 'es',
    total_cents: 100000, authorized_at: null, captured_at: null,
    created_at: ago(10), updated_at: ago(10), ...over.order,
  }],
  order_items: [{ id: 'i1', order_id: 'o1', item_type: over.itemType ?? 'gift_card', sort_order: 0, total_cents: 100000 }],
  order_payments: [{
    id: 'p1', order_id: 'o1', kind: 'tilopay', amount_cents: 100000, status: 'pending',
    tilopay_tpt: null, tilopay_auth: null, tilopay_method: null, ...over.payment,
  }],
})

function services(tables: FakeTables, over: {
  consult?: TilopayConsultResult | (() => TilopayConsultResult)
  notify?: boolean
  pipeline?: (orderId: string) => void
  fulfill?: (id: string) => void
} = {}) {
  const calls = { consult: [] as string[], pipeline: [] as string[], fulfill: [] as string[], sleep: [] as number[] }
  const sent: Array<{ subject: string; html: string }> = []
  const svc: RecoveryServices = {
    consult: async (orderNumber) => {
      calls.consult.push(orderNumber)
      const c = over.consult ?? { ok: true, transactions: [tx()] }
      return typeof c === 'function' ? c() : c
    },
    notify: async (email) => {
      sent.push(email)
      return over.notify ?? true
    },
    sleep: async (ms) => {
      calls.sleep.push(ms)
    },
    runPipeline: async (orderId) => {
      calls.pipeline.push(orderId)
      // The real pipeline mints the cards and marks the order fulfilled.
      ;(over.pipeline ?? ((id) => { tables.orders.find((o) => o.id === id)!.status = 'fulfilled' }))(orderId)
    },
    fulfill: async (id) => {
      calls.fulfill.push(id)
      ;(over.fulfill ?? ((x) => { tables.gc_orders.find((o) => o.id === x)!.status = 'fulfilled' }))(id)
    },
    tenderFor: () => 'Visa/MC Web',
    siteUrl: 'https://mimosa.example',
    now: () => NOW,
  }
  return { svc, calls, sent }
}

describe('recoverOrderPayment — an order from the bag', () => {
  it('finishes a charged gift-card order the way the redirect would have', async () => {
    const tables = bagTables()
    const { svc, calls, sent } = services(tables)

    const outcome = await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)

    expect(outcome).toEqual({ result: 'completed', transactionId: '6590904', notified: true })
    expect(calls.consult).toEqual(['MO-0003FD'])
    expect(calls.pipeline).toEqual(['o1'])
    expect(tables.orders[0]).toMatchObject({ status: 'fulfilled', authorized_at: NOW.toISOString(), captured_at: NOW.toISOString() })
    expect(tables.order_payments[0]).toMatchObject({ status: 'captured', tilopay_tpt: '6590904', tilopay_auth: '123456' })
    expect(sent.map((e) => e.subject)).toEqual([
      'Pedido completado tras verificar el pago en Tilopay: MO-0003FD, $1,000.00, transacción 6590904',
    ])
    expect(sent[0].html).toContain('https://mimosa.example/admin/pedidos')
  })

  it('marks the order captured before the pipeline runs, so the pipeline never sees an unpaid order', async () => {
    const tables = bagTables()
    let seen: unknown
    const { svc } = services(tables, { pipeline: () => { seen = { ...tables.orders[0] }.status } })
    await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)
    expect(seen).toBe('captured')
  })

  it('says the order is still in process when the pipeline did not complete it', async () => {
    const tables = bagTables()
    const { svc, sent } = services(tables, { pipeline: () => { /* card not minted: order stays captured */ } })
    const outcome = await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)
    expect(outcome).toMatchObject({ result: 'processing' })
    expect(tables.orders[0].status).toBe('captured') // the orders cron resumes it from here
    expect(sent[0].subject).toContain('pedido en proceso')
  })

  it('does not ask Tilopay about an order that is not waiting for a card payment', async () => {
    for (const over of [
      { order: { status: 'captured' } },
      { order: { status: 'expired' } },
      { payment: { status: 'failed' } },
      { payment: { kind: 'gift_card' } },
    ]) {
      const tables = bagTables(over)
      const { svc, calls } = services(tables)
      expect(await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)).toEqual({ result: 'skipped' })
      expect(calls.consult).toEqual([])
    }
  })

  it('skips an order that does not exist', async () => {
    const tables = bagTables()
    const { svc } = services(tables)
    expect(await recoverOrderPayment(fakeSupabase(tables), 'nope', svc)).toEqual({ result: 'skipped' })
  })

  it('leaves the order alone when Tilopay has no approved payment', async () => {
    const tables = bagTables()
    const { svc, calls, sent } = services(tables, { consult: { ok: true, transactions: [tx({ code: '', auth: null })] } })
    expect(await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)).toEqual({ result: 'not_paid' })
    expect(tables.orders[0].status).toBe('totals_verified')
    expect(tables.order_payments[0].status).toBe('pending')
    expect(calls.pipeline).toEqual([])
    expect(sent).toEqual([])
  })

  it('stands down when the redirect takes the order while Tilopay is being asked', async () => {
    const tables = bagTables()
    const { svc, calls, sent } = services(tables, {
      consult: () => {
        // The genuine redirect lands now and claims the order itself.
        Object.assign(tables.orders[0], { status: 'captured' })
        Object.assign(tables.order_payments[0], { status: 'captured', tilopay_tpt: '6590904', tilopay_method: '||Visa|4242' })
        return { ok: true, transactions: [tx()] }
      },
    })
    expect(await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)).toEqual({ result: 'claimed_elsewhere' })
    expect(calls.pipeline).toEqual([])
    expect(tables.order_payments[0].tilopay_method).toBe('||Visa|4242') // the redirect's data is not overwritten
    expect(sent).toEqual([])
  })

  it('waits the grace period when asked to', async () => {
    const tables = bagTables()
    const { svc, calls } = services(tables)
    await recoverOrderPayment(fakeSupabase(tables), 'o1', svc, { graceMs: 20000 })
    expect(calls.sleep).toEqual([20000])
  })

  it('stores the method read from the redirect when it names the same transaction', async () => {
    const tables = bagTables()
    const { svc } = services(tables)
    await recoverOrderPayment(fakeSupabase(tables), 'o1', svc, { hint: { tpt: '6590904', brand: 'Visa', lastDigits: '4242' } })
    expect(tables.order_payments[0].tilopay_method).toBe('||Visa|4242')
  })

  it('alerts staff once about an approved payment on an order with a treatment, and books nothing', async () => {
    const tables = bagTables({ itemType: 'service' })
    const db = fakeSupabase(tables)
    const { svc, calls, sent } = services(tables, { consult: { ok: true, transactions: [tx({ capture: 'Authorization' })] } })

    const first = await recoverOrderPayment(db, 'o1', svc)
    const second = await recoverOrderPayment(db, 'o1', svc)

    expect(first).toEqual({ result: 'review', reason: 'has_services', transactionId: '6590904', notified: true })
    expect(second).toEqual({ result: 'review', reason: 'has_services', transactionId: '6590904', notified: false })
    expect(sent.map((e) => e.subject)).toEqual([
      'Pago aprobado en Tilopay sin pedido completado: MO-0003FD, $1,000.00, transacción 6590904',
    ])
    expect(calls.pipeline).toEqual([])
    expect(tables.orders[0].status).toBe('totals_verified')
    expect(tables.order_payments[0].status).toBe('pending')
    expect(tables.orders[0].failure_detail).toContain('transacción 6590904')
  })

  it('tries the alert again on the next run when the email was not accepted', async () => {
    const tables = bagTables({ itemType: 'service' })
    const { svc } = services(tables, { notify: false })
    expect(await recoverOrderPayment(fakeSupabase(tables), 'o1', svc)).toMatchObject({ result: 'review', notified: false })
    expect(tables.orders[0].failure_detail).toBeNull()
  })
})

/** A database that does not answer its next read of this table, and answers every read after it. */
const notAnswering = (tables: FakeTables, table: string) => {
  let left = 1
  return fakeSupabase(tables, { readFails: (asked) => asked === table && left-- > 0 })
}

// "Skipped" is the answer for an order the database described as not waiting
// for a card payment. An order it did not answer for is not that: nothing is
// known about it, and on the last look before it expires "skipped" let it
// expire with Tilopay never asked.
describe('recoverOrderPayment — an order the database did not answer for', () => {
  it('does not take an order whose row was not answered for one that is not waiting for a payment', async () => {
    const tables = bagTables()
    const { svc, calls } = services(tables)

    await expect(recoverOrderPayment(notAnswering(tables, 'orders'), 'o1', svc)).rejects.toThrow(
      'order o1 could not be read: the database did not answer'
    )

    expect(calls.consult).toEqual([])
    expect(tables.orders[0].status).toBe('totals_verified')
  })

  it('does not take an order whose payments were not answered for one with no card payment open', async () => {
    const tables = bagTables()
    const { svc, calls } = services(tables)

    await expect(recoverOrderPayment(notAnswering(tables, 'order_payments'), 'o1', svc)).rejects.toThrow(
      'order o1 could not be read (its payments): the database did not answer'
    )

    expect(calls.consult).toEqual([])
    expect(tables.orders[0].status).toBe('totals_verified')
  })

  // No items reads as "gift cards only, charged at once" (isImmediateCapture):
  // a treatment whose amount Tilopay only holds was then reported to staff as
  // "approved but not captured", with no word about the appointment.
  it('does not judge an order whose items were not answered: a treatment is not taken for gift cards only', async () => {
    const tables = bagTables({ itemType: 'service' })
    const { svc, calls, sent } = services(tables, { consult: { ok: true, transactions: [tx({ capture: 'Authorization' })] } })

    await expect(recoverOrderPayment(notAnswering(tables, 'order_items'), 'o1', svc)).rejects.toThrow(
      'order o1 could not be read (its items): the database did not answer'
    )

    expect(calls.consult).toEqual([])
    expect(sent).toEqual([])
    expect(tables.orders[0].failure_detail).toBeNull()
  })

  it('does not finish a treatment order as if it held only gift cards when Tilopay reports its amount captured', async () => {
    // Its hold was captured by hand in Tilopay's portal: with the items in hand, that is for a person to decide.
    const tables = bagTables({ itemType: 'service' })
    const { svc, calls } = services(tables)

    await recoverOrderPayment(notAnswering(tables, 'order_items'), 'o1', svc).catch(() => {})

    expect(calls.pipeline).toEqual([])
    expect(tables.orders[0]).toMatchObject({ status: 'totals_verified', captured_at: null })
    expect(tables.order_payments[0].status).toBe('pending')
  })

  it('finishes the order when it is asked about again', async () => {
    const tables = bagTables()
    const db = notAnswering(tables, 'orders')
    const { svc } = services(tables)
    await recoverOrderPayment(db, 'o1', svc).catch(() => {})

    expect(await recoverOrderPayment(db, 'o1', svc)).toMatchObject({ result: 'completed' })
    expect(tables.orders[0].status).toBe('fulfilled')
  })
})

// Marking the order paid is a guarded write: no row changed means the redirect
// (or another run) took the order first. A write that was not answered changes
// no row either, and on the last look "taken elsewhere" let the order expire.
describe('recoverOrderPayment — a paid order the database would not mark as paid', () => {
  it('does not take a write that was not answered for an order something else took', async () => {
    const tables = bagTables()
    let left = 1
    const db = fakeSupabase(tables, { writeFails: (table) => table === 'orders' && left-- > 0 })
    const { svc, calls, sent } = services(tables)

    await expect(recoverOrderPayment(db, 'o1', svc)).rejects.toThrow(
      'order o1 could not be marked as paid: the database did not take the write'
    )

    expect(calls.pipeline).toEqual([])
    expect(sent).toEqual([])
    expect(tables.orders[0].status).toBe('totals_verified')
    // Asked about again, it is finished.
    expect(await recoverOrderPayment(db, 'o1', svc)).toMatchObject({ result: 'completed' })
  })
})

const gcTables = (over: Record<string, unknown> = {}): FakeTables => ({
  gc_orders: [{
    id: 'g1', order_number: 'GC261202-AB12CD', status: 'pending', total_cents: 5000,
    buyer_name: 'Ana Pérez', buyer_email: 'ana@example.com', buyer_phone: null,
    tilopay_tpt: null, tilopay_auth: null, tilopay_method: null, paid_at: null, fulfillment_error: null,
    created_at: ago(10), updated_at: ago(10), ...over,
  }],
})
const gcTx = (over: Partial<TilopayTransaction> = {}) =>
  tx({ orderNumber: 'ABCDEFGHI-GC261202-AB12CD', amountCents: 5000, ...over })

describe('recoverGiftCardOrderPayment — an order from the standalone shop', () => {
  it('marks a charged order paid and issues the card', async () => {
    const tables = gcTables()
    const { svc, calls, sent } = services(tables, { consult: { ok: true, transactions: [gcTx()] } })

    const outcome = await recoverGiftCardOrderPayment(fakeSupabase(tables), 'g1', svc)

    expect(outcome).toEqual({ result: 'completed', transactionId: '6590904', notified: true })
    expect(calls.consult).toEqual(['GC261202-AB12CD'])
    expect(calls.fulfill).toEqual(['g1'])
    expect(tables.gc_orders[0]).toMatchObject({
      status: 'fulfilled', paid_at: NOW.toISOString(), tilopay_tpt: '6590904', tilopay_auth: '123456', tilopay_response_code: '1',
    })
    expect(sent[0].subject).toBe('Pedido completado tras verificar el pago en Tilopay: GC261202-AB12CD, $50.00, transacción 6590904')
    expect(sent[0].html).toContain('https://mimosa.example/admin/giftcards/orders')
  })

  it('keeps the order paid when issuing the card fails: the gift card cron retries it', async () => {
    const tables = gcTables()
    const { svc, sent } = services(tables, {
      consult: { ok: true, transactions: [gcTx()] },
      fulfill: () => { throw new Error('Mindbody down') },
    })
    const outcome = await recoverGiftCardOrderPayment(fakeSupabase(tables), 'g1', svc)
    expect(outcome).toMatchObject({ result: 'processing' })
    expect(tables.gc_orders[0]).toMatchObject({ status: 'paid', fulfillment_error: 'Mindbody down' })
    expect(sent[0].subject).toContain('pedido en proceso')
  })

  it('does not ask Tilopay about an order that is not pending', async () => {
    const tables = gcTables({ status: 'paid' })
    const { svc, calls } = services(tables)
    expect(await recoverGiftCardOrderPayment(fakeSupabase(tables), 'g1', svc)).toEqual({ result: 'skipped' })
    expect(calls.consult).toEqual([])
  })

  it('alerts once when the approved amount is not the order amount, and issues nothing', async () => {
    const tables = gcTables()
    const db = fakeSupabase(tables)
    const { svc, calls, sent } = services(tables, { consult: { ok: true, transactions: [gcTx({ amountCents: 500 })] } })
    await recoverGiftCardOrderPayment(db, 'g1', svc)
    await recoverGiftCardOrderPayment(db, 'g1', svc)
    expect(sent).toHaveLength(1)
    expect(sent[0].html).toContain('Tilopay reporta $5.00 y el pedido es por $50.00')
    expect(calls.fulfill).toEqual([])
    expect(tables.gc_orders[0].status).toBe('pending')
  })

  it('skips an order that does not exist', async () => {
    const tables = gcTables()
    const { svc, calls } = services(tables)
    expect(await recoverGiftCardOrderPayment(fakeSupabase(tables), 'nope', svc)).toEqual({ result: 'skipped' })
    expect(calls.consult).toEqual([])
  })

  it('stands down when the redirect takes the order while Tilopay is being asked', async () => {
    const tables = gcTables()
    const { svc, calls, sent } = services(tables, {
      consult: () => {
        // The genuine redirect lands now and claims the order itself.
        Object.assign(tables.gc_orders[0], { status: 'paid', tilopay_tpt: '6590904', tilopay_method: '||Visa|4242' })
        return { ok: true, transactions: [gcTx()] }
      },
    })
    expect(await recoverGiftCardOrderPayment(fakeSupabase(tables), 'g1', svc)).toEqual({ result: 'claimed_elsewhere' })
    expect(calls.fulfill).toEqual([])
    expect(tables.gc_orders[0].tilopay_method).toBe('||Visa|4242') // the redirect's data is not overwritten
    expect(sent).toEqual([])
  })
})

// "Skipped" is the answer for an order the database described as not pending.
// A row it did not answer for is not that: nothing is known about the order,
// and on the last look before it is abandoned "skipped" let it be abandoned
// with Tilopay never asked.
describe('recoverGiftCardOrderPayment — an order the database did not answer for', () => {
  it('does not take an order whose row was not answered for one that is not pending', async () => {
    const tables = gcTables()
    const { svc, calls } = services(tables, { consult: { ok: true, transactions: [gcTx()] } })

    await expect(recoverGiftCardOrderPayment(notAnswering(tables, 'gc_orders'), 'g1', svc)).rejects.toThrow(
      'gift card order g1 could not be read: the database did not answer'
    )

    expect(calls.consult).toEqual([])
    expect(tables.gc_orders[0].status).toBe('pending')
  })

  it('finishes the order when it is asked about again', async () => {
    const tables = gcTables()
    const db = notAnswering(tables, 'gc_orders')
    const { svc } = services(tables, { consult: { ok: true, transactions: [gcTx()] } })
    await recoverGiftCardOrderPayment(db, 'g1', svc).catch(() => {})

    expect(await recoverGiftCardOrderPayment(db, 'g1', svc)).toMatchObject({ result: 'completed' })
    expect(tables.gc_orders[0].status).toBe('fulfilled')
  })
})

// Marking the order paid is a guarded write: no row changed means the redirect
// (or another run) took the order first. A write that was not answered changes
// no row either, and on the last look "taken elsewhere" let the order be
// abandoned with the card charged.
describe('recoverGiftCardOrderPayment — a paid order the database would not mark as paid', () => {
  it('does not take a write that was not answered for an order something else took', async () => {
    const tables = gcTables()
    let left = 1
    const db = fakeSupabase(tables, { writeFails: (table) => table === 'gc_orders' && left-- > 0 })
    const { svc, calls, sent } = services(tables, { consult: { ok: true, transactions: [gcTx()] } })

    await expect(recoverGiftCardOrderPayment(db, 'g1', svc)).rejects.toThrow(
      'gift card order g1 could not be marked as paid: the database did not take the write'
    )

    expect(calls.fulfill).toEqual([])
    expect(sent).toEqual([])
    expect(tables.gc_orders[0].status).toBe('pending')
    // Asked about again, it is finished.
    expect(await recoverGiftCardOrderPayment(db, 'g1', svc)).toMatchObject({ result: 'completed' })
  })
})

// "Staff were told" is written on the order before the email goes out, with a
// guarded write: no row changed means they were told already, and no second
// email is sent. A write that was not answered changes no row either.
describe('recoverGiftCardOrderPayment — an approved payment the database would not mark as reported', () => {
  it('does not take a write that was not answered for staff already told', async () => {
    const tables = gcTables()
    let left = 1
    const db = fakeSupabase(tables, { writeFails: (table) => table === 'gc_orders' && left-- > 0 })
    const { svc, sent } = services(tables, { consult: { ok: true, transactions: [gcTx({ amountCents: 500 })] } })

    await expect(recoverGiftCardOrderPayment(db, 'g1', svc)).rejects.toThrow(
      'gift card order g1 could not be marked as reported to staff: the database did not take the write'
    )

    expect(sent).toEqual([])
    expect(tables.gc_orders[0]).toMatchObject({ status: 'pending', fulfillment_error: null })
    // Asked about again, staff are told.
    expect(await recoverGiftCardOrderPayment(db, 'g1', svc)).toMatchObject({ result: 'review', notified: true })
    expect(sent).toHaveLength(1)
  })
})

describe('pendingOrderIds', () => {
  const order = (id: string, minutesOld: number, over: Record<string, unknown> = {}) =>
    ({ id, status: 'totals_verified', failure_detail: null, created_at: ago(minutesOld), ...over })
  const pay = (order_id: string, over: Record<string, unknown> = {}) =>
    ({ id: `p-${order_id}`, order_id, kind: 'tilopay', status: 'pending', ...over })

  it('lists unpaid orders that reached Tilopay, old enough to have paid and young enough to matter', async () => {
    const tables: FakeTables = {
      orders: [
        order('too-fresh', 2),
        order('ready', 6),
        order('older', 90),
        order('too-old', 121),
        order('paid', 6, { status: 'captured' }),
        order('alerted', 6, { failure_detail: 'Pago aprobado en Tilopay…' }),
        order('never-reached-tilopay', 6),
        order('gift-card-covered', 6),
      ],
      order_payments: [
        pay('too-fresh'), pay('ready'), pay('older'), pay('too-old'), pay('paid', { status: 'captured' }), pay('alerted'),
        pay('never-reached-tilopay', { status: 'failed' }),
        pay('gift-card-covered', { kind: 'gift_card' }),
      ],
    }
    expect(await pendingOrderIds(fakeSupabase(tables), NOW)).toEqual(['ready', 'older'])
  })

  it('does not answer "no order is waiting" when the orders were not answered', async () => {
    const tables: FakeTables = { orders: [order('ready', 6)], order_payments: [pay('ready')] }
    await expect(pendingOrderIds(notAnswering(tables, 'orders'), NOW)).rejects.toThrow(
      'could not be read: the database did not answer'
    )
  })

  it('nor when their card payments were not answered', async () => {
    const tables: FakeTables = { orders: [order('ready', 6)], order_payments: [pay('ready')] }
    await expect(pendingOrderIds(notAnswering(tables, 'order_payments'), NOW)).rejects.toThrow(
      'could not be read: the database did not answer'
    )
  })

  it('asks about the newest first and caps the list', async () => {
    const tables: FakeTables = {
      orders: [order('a', 60), order('b', 30), order('c', 10)],
      order_payments: [pay('a'), pay('b'), pay('c')],
    }
    expect(await pendingOrderIds(fakeSupabase(tables), NOW, 2)).toEqual(['c', 'b'])
  })
})

// The cron asks this before the last look at day-old orders: the ones not
// named here are expired without Tilopay being asked.
describe('withPendingCardPayment', () => {
  const tables = (): FakeTables => ({
    order_payments: [
      { id: 'p-a', order_id: 'a', kind: 'tilopay', status: 'pending' },
      { id: 'p-b', order_id: 'b', kind: 'tilopay', status: 'failed' },
    ],
  })

  it('names the orders whose card payment is still open', async () => {
    expect(await withPendingCardPayment(fakeSupabase(tables()), ['b', 'a', 'c'])).toEqual(['a'])
  })

  it('does not answer "none of them" when the payments were not answered', async () => {
    await expect(withPendingCardPayment(notAnswering(tables(), 'order_payments'), ['b', 'a', 'c'])).rejects.toThrow(
      'could not be read: the database did not answer'
    )
  })
})

describe('pendingGiftCardOrderIds', () => {
  it('lists pending standalone orders inside the same window', async () => {
    const row = (id: string, minutesOld: number, over: Record<string, unknown> = {}) =>
      ({ id, status: 'pending', fulfillment_error: null, created_at: ago(minutesOld), ...over })
    const tables: FakeTables = {
      gc_orders: [
        row('too-fresh', 1), row('ready', 5), row('too-old', 200),
        row('paid', 5, { status: 'paid' }), row('alerted', 5, { fulfillment_error: 'Pago aprobado en Tilopay…' }),
      ],
    }
    expect(await pendingGiftCardOrderIds(fakeSupabase(tables), NOW)).toEqual(['ready'])
  })

  it('does not answer "no order is waiting" when the orders were not answered', async () => {
    const tables: FakeTables = {
      gc_orders: [{ id: 'ready', status: 'pending', fulfillment_error: null, created_at: ago(5) }],
    }
    await expect(pendingGiftCardOrderIds(notAnswering(tables, 'gc_orders'), NOW)).rejects.toThrow(
      'could not be read: the database did not answer'
    )
  })
})

describe('claimCallbackCheck', () => {
  it('lets one redirect per order through every 30 seconds', async () => {
    const tables: FakeTables = { orders: [{ id: 'o1', status: 'totals_verified', created_at: ago(5), updated_at: ago(2) }] }
    const db = fakeSupabase(tables)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', NOW, ago(5))).toBe(true)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', NOW, ago(5))).toBe(false)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', new Date(NOW.getTime() + 29_000), ago(5))).toBe(false)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', new Date(NOW.getTime() + 31_000), ago(5))).toBe(true)
  })

  // MO-000473, 12 Dec 2026: the buyer was back from paying 23 seconds after
  // placing the order. The order had been saved at that moment, and nothing
  // had touched it since: the first check is never one too many.
  it('lets the first check of an order through however soon the buyer is back, then one every 30 seconds', async () => {
    const placed = new Date(NOW.getTime() - 23_000).toISOString()
    const tables: FakeTables = { orders: [{ id: 'o1', status: 'totals_verified', created_at: placed, updated_at: placed }] }
    const db = fakeSupabase(tables)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', NOW, placed)).toBe(true)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', NOW, placed)).toBe(false)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', new Date(NOW.getTime() + 29_000), placed)).toBe(false)
    expect(await claimCallbackCheck(db, 'orders', 'o1', 'totals_verified', new Date(NOW.getTime() + 31_000), placed)).toBe(true)
  })

  it('refuses an order that is no longer waiting for payment', async () => {
    const tables: FakeTables = { orders: [{ id: 'o1', status: 'captured', created_at: ago(2), updated_at: ago(2) }] }
    expect(await claimCallbackCheck(fakeSupabase(tables), 'orders', 'o1', 'totals_verified', NOW, ago(2))).toBe(false)
  })
})

describe('recoverPendingPayments — one cron pass', () => {
  it('asks about every order and counts what happened', async () => {
    const outcomes: Record<string, RecoveryOutcome> = {
      a: { result: 'not_paid' },
      b: { result: 'completed', transactionId: '1', notified: true },
      c: { result: 'processing', transactionId: '2', notified: true },
      d: { result: 'review', reason: 'has_services', transactionId: '3', notified: true },
      e: { result: 'claimed_elsewhere' },
      f: { result: 'skipped' },
    }
    const asked: string[] = []
    const tally = await recoverPendingPayments(Object.keys(outcomes), async (id) => {
      asked.push(id)
      return outcomes[id]
    })
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(tally).toEqual({ checked: 6, recovered: 2, needReview: 1, failed: 0, outcomes, threw: [] })
  })

  it('stops after two failures in a row: Tilopay is down, and the next run starts over', async () => {
    const asked: string[] = []
    const tally = await recoverPendingPayments(['a', 'b', 'c', 'd'], async (id) => {
      asked.push(id)
      return { result: 'unknown', error: 'HTTP 503' }
    })
    expect(asked).toEqual(['a', 'b'])
    expect(tally).toMatchObject({ checked: 2, failed: 2 })
  })

  it('keeps going past a single failure, and past an order that throws', async () => {
    const asked: string[] = []
    const tally = await recoverPendingPayments(['a', 'b', 'c', 'd'], async (id) => {
      asked.push(id)
      if (id === 'a') return { result: 'unknown', error: 'timeout' }
      if (id === 'c') throw new Error('boom')
      return { result: 'not_paid' }
    })
    expect(asked).toEqual(['a', 'b', 'c', 'd'])
    expect(tally).toMatchObject({ checked: 4, failed: 2 })
  })

  it('names the orders whose check threw: nothing was learned about them', async () => {
    const tally = await recoverPendingPayments(['a', 'b', 'c'], async (id) => {
      if (id === 'b') throw new Error('order b could not be read')
      return { result: 'not_paid' }
    })
    expect(tally.threw).toEqual(['b'])
    expect(Object.keys(tally.outcomes)).toEqual(['a', 'c'])
  })

  it('stops when the time budget is spent', async () => {
    let clock = 0
    const asked: string[] = []
    await recoverPendingPayments(
      ['a', 'b', 'c'],
      async (id) => {
        asked.push(id)
        clock += 60_000
        return { result: 'not_paid' }
      },
      { budgetMs: 100_000, clock: () => clock }
    )
    expect(asked).toEqual(['a', 'b'])
  })
})
