import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import {
  bookRoute, resetWorld, seedGiftCardOrder, seedServiceOrder, slotTakenRoute, world,
} from '@/lib/testing/orderPipelineWorld'

// The admin "Reintentar" button, through the real route and the real pipeline,
// against an in-memory database (see lib/testing/orderPipelineWorld.ts).
// Who is asking. An admin with no branch lock unless a test says otherwise.
const who = vi.hoisted(() => ({ ctx: null as { email: string; locationConfigId?: string | null } | null }))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => who.ctx }))
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/giftshop/fulfillment', async () => (await import('@/lib/testing/orderPipelineWorld')).fulfillmentModule)
vi.mock('@/lib/orders/orderReceipt', async () => (await import('@/lib/testing/orderPipelineWorld')).orderReceiptModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)

import { POST } from './route'

const act = (action: string) =>
  POST(
    new NextRequest('https://mimosa.example/api/admin/orders/o1', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
    { params: Promise.resolve({ id: 'o1' }) }
  )
const retry = () => act('retry')
const order = () => world.tables.orders[0]

beforeEach(() => {
  resetWorld()
  who.ctx = { email: 'recepcion@example.com' }
  vi.stubGlobal('fetch', bookRoute)
})
afterEach(() => vi.unstubAllGlobals())

describe('POST /api/admin/orders/[id] with action "retry"', () => {
  it('refuses an order whose card was declined, says why in Spanish, and issues no gift card', async () => {
    seedGiftCardOrder({ status: 'totals_verified', failure_code: 'auth_declined' }, { status: 'failed' })

    const res = await retry()

    expect(world.calls).toEqual([])
    expect(world.tables.gc_orders).toEqual([])
    expect(order()).toMatchObject({ status: 'totals_verified', failure_code: 'auth_declined', captured_at: null })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/no tiene un pago confirmado/)
  })

  it('finishes a paid order whose gift card was not issued the first time', async () => {
    seedGiftCardOrder(
      { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z', failure_code: 'posting_failed' },
      { status: 'captured', tilopay_tpt: '6590904' }
    )

    const res = await retry()

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    expect(world.calls).toContain('giftcard:issue MO-0004AB-G1')
    expect(order().status).toBe('fulfilled')
  })
})

describe('POST /api/admin/orders/[id] with action "capture"', () => {
  it('captures a hold whose capture had failed, then posts the sale', async () => {
    seedServiceOrder(
      { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z', failure_code: 'capture_failed' },
      { status: 'failed', tilopay_tpt: '6590905' }
    )

    const res = await act('capture')

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    // Captured once, by the action: the pipeline does not capture it again.
    expect(world.calls).toEqual(['tilopay:capture', 'mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001 })
  })

  it('finishes an order that was charged and then marked "capture failed", without asking Tilopay again', async () => {
    seedServiceOrder(
      {
        status: 'captured', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
        failure_code: 'capture_failed',
      },
      { status: 'failed', tilopay_tpt: '6590905' }
    )
    world.tilopayRefuses = true // as Tilopay does for a hold it already captured

    const res = await act('capture')

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', failure_code: null, mindbody_sale_id: 9001 })
  })

  it('still reports a refused capture on an order that was never charged', async () => {
    seedServiceOrder(
      { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z', failure_code: 'capture_failed' },
      { status: 'failed', tilopay_tpt: '6590905' }
    )
    world.tilopayRefuses = true

    const res = await act('capture')

    expect(res.status).toBe(502)
    expect((await res.json()).error).toBe('Tilopay rechazó la captura')
    expect(world.calls).toEqual(['tilopay:capture'])
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null })
  })
})

// What the answer of Tilopay decides here. Whether an answer is a "no" is read
// from its body, not from the HTTP status: see lib/payments/tilopay.test.ts.
describe('POST /api/admin/orders/[id] with action "void"', () => {
  const seedHeld = () =>
    seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

  it('releases the hold and cancels the order when Tilopay approves', async () => {
    seedHeld()

    const res = await act('void')

    expect(res.status).toBe(200)
    expect(world.calls).toEqual(['tilopay:void'])
    expect(world.tables.order_payments[0].status).toBe('voided')
    expect(order().status).toBe('cancelled')
  })

  it('changes nothing when Tilopay rejects the void: the hold is still on the card', async () => {
    seedHeld()
    world.tilopayRefuses = true

    const res = await act('void')

    expect(res.status).toBe(502)
    expect((await res.json()).error).toBe('Tilopay rechazó la anulación')
    expect(world.tables.order_payments[0].status).toBe('authorized')
    expect(order().status).toBe('authorized')
  })
})

// Tilopay could not be asked, or did not answer: the admin is told which, in
// place of "Tilopay rechazó", because the second may have moved the money.
describe('POST /api/admin/orders/[id] when there is no answer from Tilopay', () => {
  const seedCaptureFailed = () =>
    seedServiceOrder(
      { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z', failure_code: 'capture_failed' },
      { status: 'failed', tilopay_tpt: '6590905' }
    )

  it('says that Tilopay could not be reached and that nothing was changed', async () => {
    seedCaptureFailed()
    world.tilopayUnanswered = 'not_sent'

    const res = await act('capture')

    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/No se pudo conectar con Tilopay.*No se hizo ningún cambio/)
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null })
  })

  it('says to check Tilopay first when the capture was sent and no answer came back', async () => {
    seedCaptureFailed()
    world.tilopayUnanswered = 'no_answer'

    const res = await act('capture')

    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/Tilopay no respondió.*revisa la transacción en Tilopay/)
    expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', captured_at: null })
  })

  it('does not mark an order refunded when the refund got no answer', async () => {
    seedServiceOrder(
      { status: 'fulfilled', captured_at: '2026-12-02T20:31:05.000Z', mindbody_sale_id: 9001 },
      { status: 'captured', tilopay_tpt: '6590905' }
    )
    world.tilopayUnanswered = 'no_answer'

    const res = await act('refund')

    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/Tilopay no respondió.*revisa la transacción en Tilopay/)
    expect(world.calls).toEqual(['tilopay:refund'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order().status).toBe('fulfilled')
  })
})

describe('POST /api/admin/orders/[id] with action "refund"', () => {
  const seedFinished = () =>
    seedServiceOrder(
      {
        status: 'fulfilled', captured_at: '2026-12-02T20:31:05.000Z', fulfilled_at: '2026-12-02T20:31:09.000Z',
        mindbody_sale_id: 9001, notes: null,
      },
      { status: 'captured', tilopay_tpt: '6590905' }
    )

  it('marks the order refunded and emits the credit note when Tilopay approves', async () => {
    seedFinished()

    const res = await act('refund')

    expect(res.status).toBe(200)
    expect(world.calls).toEqual(['tilopay:refund', 'credit-note'])
    expect(world.tables.order_payments[0].status).toBe('refunded')
    expect(order()).toMatchObject({ status: 'refunded', pos_refund_required: true })
  })

  it('changes nothing when Tilopay rejects the refund: no credit note, and the order is not marked refunded', async () => {
    seedFinished()
    world.tilopayRefuses = true

    const res = await act('refund')

    expect(res.status).toBe(502)
    expect((await res.json()).error).toBe('Tilopay rechazó el reembolso')
    expect(world.calls).toEqual(['tilopay:refund'])
    expect(world.tables.order_payments[0].status).toBe('captured')
    expect(order()).toMatchObject({ status: 'fulfilled', notes: null })
    expect(order().pos_refund_required).toBeFalsy()
  })
})

// A slot that was lost after the card was authorized: the order is cancelled
// and the hold should have been released. `cardStatus` says what became of it.
const lostSlot = (cardStatus: string) =>
  seedServiceOrder(
    { status: 'cancelled', failure_code: 'slot_lost_voided', notes: 'Pedido web' },
    { status: cardStatus, tilopay_tpt: '6590905' }
  )
const card = () => world.tables.order_payments[0]

describe('POST /api/admin/orders/[id] with action "void" on a lost slot whose hold was not released', () => {
  it('releases the hold at Tilopay and records it', async () => {
    lostSlot('failed')

    const res = await act('void')

    expect(res.status).toBe(200)
    expect(world.calls).toEqual(['tilopay:void'])
    expect(card().status).toBe('voided')
    expect(order().status).toBe('cancelled')
  })

  it('changes nothing when Tilopay refuses again', async () => {
    lostSlot('failed')
    world.tilopayRefuses = true

    const res = await act('void')

    expect(res.status).toBe(502)
    expect(card().status).toBe('failed')
  })
})

describe('POST /api/admin/orders/[id] with action "hold_released"', () => {
  it('records that the hold is gone and who said so, without calling Tilopay', async () => {
    lostSlot('failed')

    const res = await act('hold_released')

    expect(res.status).toBe(200)
    expect(world.calls).toEqual([])
    expect(card().status).toBe('voided')
    expect(order()).toMatchObject({
      status: 'cancelled',
      notes: 'Pedido web | Retención dada por liberada por recepcion@example.com',
    })
  })

  // Marking a card row `voided` tells the pipeline the money is gone, so it is
  // only ever done for a lost slot with a hold still open.
  it.each([
    ['an order waiting for its capture', { status: 'authorized' }, 'authorized'],
    ['a booked order whose capture failed', { status: 'booked', failure_code: 'capture_failed' }, 'failed'],
    ['a declined card', { status: 'totals_verified', failure_code: 'auth_declined' }, 'failed'],
    ['a lost slot whose hold was already released', { status: 'cancelled', failure_code: 'slot_lost_voided' }, 'voided'],
  ])('refuses %s and leaves its card row as it was', async (_what, orderState, cardStatus) => {
    seedServiceOrder(orderState, { status: cardStatus, tilopay_tpt: '6590905' })

    const res = await act('hold_released')

    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/no tiene una retención/)
    expect(card().status).toBe(cardStatus)
    expect(order().status).toBe(orderState.status)
    expect(world.calls).toEqual([])
  })
})

// A capture that did not come back approved may have gone through all the
// same: its answer was lost, or it is a second capture of a hold Tilopay had
// already captured. Asking again only gets a refusal, so staff look the order
// up in the Tilopay portal and, when the charge is there, say so here.
describe('POST /api/admin/orders/[id] with action "charge_confirmed"', () => {
  it('records the charge and who confirmed it, without calling Tilopay, and finishes the order', async () => {
    seedServiceOrder(
      { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z', failure_code: 'capture_failed', notes: 'Pedido web' },
      { status: 'failed', tilopay_tpt: '6590905' }
    )

    const res = await act('charge_confirmed')

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    // No capture is asked of Tilopay: the money is already there.
    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(card().status).toBe('captured')
    expect(order()).toMatchObject({
      status: 'fulfilled', failure_code: null, mindbody_sale_id: 9001,
      notes: 'Pedido web | Cobro confirmado en Tilopay por recepcion@example.com',
    })
    expect(order().captured_at).toBeTruthy()
  })

  it('works the same when the capture got no answer and the card row was left as it was', async () => {
    seedServiceOrder(
      { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z', failure_code: 'capture_failed' },
      { status: 'authorized', tilopay_tpt: '6590905' }
    )

    const res = await act('charge_confirmed')

    expect(res.status).toBe(200)
    expect(world.calls).toEqual(['mindbody:preflight', 'invoice', 'mindbody:sale'])
    expect(order().status).toBe('fulfilled')
  })

  // Saying "it was charged" completes the order with no further check, so it
  // is only ever accepted for a capture that failed and is still open.
  it.each([
    ['a booked order with no failed capture', { status: 'booked', booked_at: '2026-12-02T20:31:00.000Z' }, 'authorized'],
    ['an order waiting for its booking', { status: 'authorized' }, 'authorized'],
    ['a declined card', { status: 'totals_verified', failure_code: 'auth_declined' }, 'failed'],
    ['a lost slot whose hold was not released', { status: 'cancelled', failure_code: 'slot_lost_voided' }, 'failed'],
    ['a failed capture whose hold was released since', { status: 'booked', failure_code: 'capture_failed' }, 'voided'],
  ])('refuses %s and changes nothing', async (_what, orderState, cardStatus) => {
    seedServiceOrder(orderState, { status: cardStatus, tilopay_tpt: '6590905' })

    const res = await act('charge_confirmed')

    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/no tiene un cobro pendiente de confirmar/)
    expect(world.calls).toEqual([])
    expect(card().status).toBe(cardStatus)
    expect(order()).toMatchObject({ status: orderState.status, captured_at: null, mindbody_sale_id: null })
  })
})

// The buttons are drawn from a list that can be minutes old, and the route
// answers any request an admin session sends. So capture, void and refund read
// the order as it is now, and ask nothing of Tilopay unless the money is where
// the action expects it.
describe('POST /api/admin/orders/[id]: capture, void and refund look at the order first', () => {
  const BOOKED = '2026-12-02T20:31:00.000Z'
  const CHARGED = '2026-12-02T20:31:05.000Z'

  describe('capture', () => {
    it.each([
      ['a declined card', { status: 'totals_verified', failure_code: 'auth_declined' }, 'failed'],
      ['a lost slot, whose booking no longer exists', { status: 'cancelled', failure_code: 'slot_lost_voided' }, 'failed'],
      ['an order whose hold was released', { status: 'cancelled' }, 'voided'],
      ['a refunded order', { status: 'refunded', captured_at: CHARGED }, 'refunded'],
      ['a booked order whose hold was released since', { status: 'booked', booked_at: BOOKED, failure_code: 'capture_failed' }, 'voided'],
    ])('refuses %s and asks nothing of Tilopay', async (_what, orderState, cardStatus) => {
      seedServiceOrder(orderState, { status: cardStatus, tilopay_tpt: '6590905' })

      const res = await act('capture')

      expect(res.status).toBe(409)
      expect((await res.json()).error).toMatch(/no tiene una autorización que cobrar/)
      expect(world.calls).toEqual([])
      expect(card().status).toBe(cardStatus)
      expect(order().status).toBe(orderState.status)
    })

    it('books the appointment before it charges an order that was never booked', async () => {
      seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

      const res = await act('capture')

      expect(res.status).toBe(200)
      expect(world.calls.slice(0, 2)).toEqual(['book', 'tilopay:capture'])
      expect(world.calls.filter((c) => c === 'tilopay:capture')).toHaveLength(1)
      expect(order().status).toBe('fulfilled')
    })

    // Charged first, this order lost its slot with the money taken: nothing
    // to void (a charge needs a refund) and "autorización anulada" on record.
    it('never charges an order whose slot turns out to be taken: the hold is released', async () => {
      vi.stubGlobal('fetch', slotTakenRoute)
      const alarm = vi.spyOn(console, 'error').mockImplementation(() => {})
      seedServiceOrder({ status: 'authorized' }, { status: 'authorized', tilopay_tpt: '6590905' })

      const res = await act('capture')
      alarm.mockRestore()

      expect((await res.json()).outcome).toEqual({ ok: false, reason: 'slot_lost' })
      expect(world.calls).toEqual(['book', 'tilopay:void'])
      expect(card().status).toBe('voided')
      expect(order()).toMatchObject({ status: 'cancelled', captured_at: null })
    })
  })

  describe('void', () => {
    it.each([
      ['an order that was charged since', { status: 'fulfilled', booked_at: BOOKED, captured_at: CHARGED, mindbody_sale_id: 9001 }, 'captured'],
      ['an order charged a moment ago, its card row not yet updated', { status: 'captured', booked_at: BOOKED, captured_at: CHARGED }, 'authorized'],
      ['a declined card, where nothing was ever held', { status: 'totals_verified', failure_code: 'auth_declined' }, 'failed'],
      ['a lost slot whose hold was already released', { status: 'cancelled', failure_code: 'slot_lost_voided' }, 'voided'],
      ['a refunded order', { status: 'refunded', captured_at: CHARGED }, 'refunded'],
    ])('refuses %s and asks nothing of Tilopay', async (_what, orderState, cardStatus) => {
      seedServiceOrder(orderState, { status: cardStatus, tilopay_tpt: '6590905' })

      const res = await act('void')

      expect(res.status).toBe(409)
      expect((await res.json()).error).toMatch(/no tiene una autorización que anular/)
      expect(world.calls).toEqual([])
      expect(card().status).toBe(cardStatus)
      expect(order().status).toBe(orderState.status)
    })

    it('releases the hold of a booked order whose capture failed', async () => {
      seedServiceOrder(
        { status: 'booked', booked_at: BOOKED, failure_code: 'capture_failed' },
        { status: 'failed', tilopay_tpt: '6590905' }
      )

      const res = await act('void')

      expect(res.status).toBe(200)
      expect(world.calls).toEqual(['tilopay:void'])
      expect(card().status).toBe('voided')
      expect(order().status).toBe('cancelled')
    })

    it('keeps the date the order was cancelled when the hold of a lost slot is released later', async () => {
      seedServiceOrder(
        { status: 'cancelled', failure_code: 'slot_lost_voided', cancelled_at: '2026-12-01T15:00:00.000Z' },
        { status: 'failed', tilopay_tpt: '6590905' }
      )

      const res = await act('void')

      expect(res.status).toBe(200)
      expect(card().status).toBe('voided')
      expect(order()).toMatchObject({ status: 'cancelled', cancelled_at: '2026-12-01T15:00:00.000Z' })
    })
  })

  describe('refund', () => {
    it.each([
      ['an order that was already refunded', { status: 'refunded', captured_at: CHARGED, mindbody_sale_id: 9001 }, 'refunded'],
      ['a hold that was never charged', { status: 'authorized' }, 'authorized'],
      ['a booked order whose capture failed', { status: 'booked', booked_at: BOOKED, failure_code: 'capture_failed' }, 'failed'],
      ['a declined card', { status: 'totals_verified', failure_code: 'auth_declined' }, 'failed'],
      ['an order whose hold was released', { status: 'cancelled' }, 'voided'],
    ])('refuses %s and asks nothing of Tilopay', async (_what, orderState, cardStatus) => {
      seedServiceOrder(orderState, { status: cardStatus, tilopay_tpt: '6590905' })

      const res = await act('refund')

      expect(res.status).toBe(409)
      expect((await res.json()).error).toMatch(/no tiene un cobro que reembolsar/)
      expect(world.calls).toEqual([])
      expect(card().status).toBe(cardStatus)
      expect(order().status).toBe(orderState.status)
    })

    it.each([
      ['captured', {}],
      ['posted', { mindbody_sale_id: 9001 }],
      ['invoiced', { mindbody_sale_id: 9001 }],
    ])('still refunds a charged order that stopped at "%s"', async (status, extra) => {
      seedServiceOrder(
        { status, booked_at: BOOKED, captured_at: CHARGED, ...extra },
        { status: 'captured', tilopay_tpt: '6590905' }
      )

      const res = await act('refund')

      expect(res.status).toBe(200)
      expect(world.calls).toEqual(['tilopay:refund', 'credit-note'])
      expect(order().status).toBe('refunded')
    })
  })
})

// A capture that failed for good: the hold lapsed, or the card was closed.
// "Reintentar" only gets refused again and the charge is not in Tilopay, so
// staff give the order up. Tilopay is always asked to release the hold first;
// only when it says no can staff close the order on their own word.
describe('POST /api/admin/orders/[id]: closing an order whose capture failed, without charging it', () => {
  const BOOKED = '2026-12-02T20:31:00.000Z'
  const seedCaptureFailed = (cardStatus = 'failed', orderState = {}) =>
    seedServiceOrder(
      { status: 'booked', booked_at: BOOKED, failure_code: 'capture_failed', notes: 'Pedido web', ...orderState },
      { status: cardStatus, tilopay_tpt: '6590905' }
    )

  describe('close_uncharged', () => {
    it('releases the hold at Tilopay, cancels the order and records who closed it', async () => {
      seedCaptureFailed()

      const res = await act('close_uncharged')

      expect(res.status).toBe(200)
      expect(world.calls).toEqual(['tilopay:void'])
      expect(card().status).toBe('voided')
      expect(order()).toMatchObject({
        status: 'cancelled', captured_at: null, mindbody_sale_id: null,
        // Why the order went no further stays on it.
        failure_code: 'capture_failed',
        notes: 'Pedido web | Cerrado sin cobro por recepcion@example.com',
      })
      expect(order().cancelled_at).toBeTruthy()
    })

    it('tells staff the appointment is still booked in Mindbody, which it does not touch', async () => {
      seedCaptureFailed()

      const json = await (await act('close_uncharged')).json()

      expect(json.manualSteps).toHaveLength(1)
      expect(json.manualSteps[0]).toMatch(/cita sigue reservada en Mindbody/)
      expect(json.manualSteps[0]).toMatch(/Pagado en línea/)
    })

    it('has no appointment to mention for an order that was never booked', async () => {
      seedCaptureFailed('failed', { status: 'authorized', booked_at: null })

      const json = await (await act('close_uncharged')).json()

      expect(json.manualSteps).toEqual([])
      expect(order().status).toBe('cancelled')
    })

    it('works the same when the capture got no answer and the card row was left as it was', async () => {
      seedCaptureFailed('authorized')

      const res = await act('close_uncharged')

      expect(res.status).toBe(200)
      expect(card().status).toBe('voided')
      expect(order().status).toBe('cancelled')
    })

    it('changes nothing when Tilopay refuses the release, and says how to go on', async () => {
      seedCaptureFailed()
      world.tilopayRefuses = true

      const res = await act('close_uncharged')
      const json = await res.json()

      expect(res.status).toBe(502)
      expect(json.needsConfirmation).toBe(true)
      expect(json.error).toMatch(/Tilopay no liberó la retención/)
      expect(json.error).toMatch(/Ya está cobrado/)
      expect(card().status).toBe('failed')
      expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', notes: 'Pedido web' })
    })
  })

  describe('no_charge_confirmed', () => {
    it('closes the order on the word of staff when Tilopay refuses the release, and records that', async () => {
      seedCaptureFailed()
      world.tilopayRefuses = true

      const res = await act('no_charge_confirmed')

      expect(res.status).toBe(200)
      // Asked first all the same: nobody's word is taken while Tilopay can still release it.
      expect(world.calls).toEqual(['tilopay:void'])
      expect(card().status).toBe('voided')
      expect(order()).toMatchObject({ status: 'cancelled', failure_code: 'capture_failed', captured_at: null })
      expect(order().notes).toBe(
        'Pedido web | Cerrado sin cobro por recepcion@example.com ' +
        '(Tilopay no liberó la retención; confirmó que allí no hay cobro ni retención)'
      )
    })

    it('releases a hold that was still on the card after all', async () => {
      seedCaptureFailed()

      const res = await act('no_charge_confirmed')

      expect(res.status).toBe(200)
      expect(world.calls).toEqual(['tilopay:void'])
      expect(card().status).toBe('voided')
      expect(order().notes).toBe('Pedido web | Cerrado sin cobro por recepcion@example.com')
    })
  })

  // No answer says nothing about the hold, so nobody's word closes the order yet.
  describe.each(['close_uncharged', 'no_charge_confirmed'])('%s', (action) => {
    it.each([
      ['Tilopay could not be reached', 'not_sent' as const, /No se pudo conectar con Tilopay/],
      ['Tilopay did not answer', 'no_answer' as const, /Tilopay no respondió/],
    ])('changes nothing when %s', async (_what, unanswered, message) => {
      seedCaptureFailed()
      world.tilopayUnanswered = unanswered

      const res = await act(action)
      const json = await res.json()

      expect(res.status).toBe(502)
      expect(json.error).toMatch(message)
      expect(json.needsConfirmation).toBeUndefined()
      expect(card().status).toBe('failed')
      expect(order()).toMatchObject({ status: 'booked', failure_code: 'capture_failed', notes: 'Pedido web' })
    })

    // Closing marks the money gone for good, so it is only ever accepted for a
    // capture that failed and is still open.
    it.each([
      ['a booked order with no failed capture', { status: 'booked', booked_at: BOOKED }, 'authorized'],
      ['an order waiting for its booking', { status: 'authorized' }, 'authorized'],
      [
        'an order that says it was charged',
        { status: 'captured', booked_at: BOOKED, captured_at: '2026-12-02T20:31:05.000Z', failure_code: 'capture_failed' },
        'failed',
      ],
      ['a declined card', { status: 'totals_verified', failure_code: 'auth_declined' }, 'failed'],
      ['a lost slot whose hold was not released', { status: 'cancelled', failure_code: 'slot_lost_voided' }, 'failed'],
      ['a failed capture whose hold was released since', { status: 'booked', failure_code: 'capture_failed' }, 'voided'],
    ])('refuses %s and asks nothing of Tilopay', async (_what, orderState, cardStatus) => {
      seedServiceOrder(orderState, { status: cardStatus, tilopay_tpt: '6590905' })

      const res = await act(action)

      expect(res.status).toBe(409)
      expect((await res.json()).error).toMatch(/no tiene un cobro fallido que cerrar/)
      expect(world.calls).toEqual([])
      expect(card().status).toBe(cardStatus)
      expect(order().status).toBe(orderState.status)
    })
  })

  it('leaves nothing to charge afterwards: "Reintentar" is refused and Tilopay is not asked again', async () => {
    seedCaptureFailed()
    await act('close_uncharged')
    world.calls = []

    const again = await act('capture')
    const rerun = await act('retry')

    expect(again.status).toBe(409)
    expect(rerun.status).toBe(409)
    expect(world.calls).toEqual([])
    expect(order()).toMatchObject({ status: 'cancelled', captured_at: null, mindbody_sale_id: null })
  })
})

describe('POST /api/admin/orders/[id] with action "card_value_checked"', () => {
  const note = 'Valor distinto: la tarjeta MO000012 dice 230.05 y Mindbody la emitió por 200.00 (gift card 10121)'
  const notes = () => world.tables.gc_orders.map((c) => c.mindbody_error)
  it('clears the value note of this order’s cards, of no other, and records who said so', async () => {
    seedGiftCardOrder({ status: 'fulfilled' }, { status: 'captured' })
    world.tables.gc_orders = [
      { id: 'g1', order_number: 'MO-0004AB-G1', mindbody_error: note },
      { id: 'g2', order_number: 'MO-0004AB-G2', mindbody_error: 'No Mindbody GC product mapped' },
      { id: 'g3', order_number: 'MO-0004AC-G1', mindbody_error: note },           // another purchase
    ]
    const res = await act('card_value_checked')
    expect(res.status).toBe(200)
    expect(notes()).toEqual([null, 'No Mindbody GC product mapped', note])
    expect(order().notes).toContain('Valor de la gift card dado por corregido por recepcion@example.com')
    expect(world.calls).toEqual([])
  })
  it('refuses an order none of whose cards carries the note', async () => {
    seedGiftCardOrder({ status: 'fulfilled' }, { status: 'captured' })
    const res = await act('card_value_checked')
    expect(res.status).toBe(409)
  })
})

// The order is read in three parts (the order, its items, its payments). A
// part the database did not answer for used to pass for "no such order" or
// "this order has no card payment", which is what staff were told.
describe('POST /api/admin/orders/[id] for an order the database did not answer for', () => {
  const chargedOrder = () =>
    seedServiceOrder(
      {
        status: 'fulfilled', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
        mindbody_sale_id: 9001,
      },
      { status: 'captured', tilopay_tpt: '6590905' }
    )
  const notAnswered = (part: 'orders' | 'order_payments', nth = 1) => {
    const answers = [...Array<boolean>(nth - 1).fill(true), false]
    if (part === 'orders') world.rowReadsAnswered.orders = answers
    else world.listReadsAnswered[part] = answers
  }

  it.each(['orders', 'order_payments'] as const)(
    'says the order could not be read and that nothing was changed (%s), and asks nothing of Tilopay',
    async (part) => {
      chargedOrder()
      notAnswered(part)

      const res = await act('refund')

      expect(res.status).toBe(500)
      expect((await res.json()).error).toMatch(/No se pudo leer el pedido.*No se hizo ningún cambio/)
      expect(world.calls).toEqual([])
      expect(order().status).toBe('fulfilled')
    }
  )

  it('does the refund when the button is pressed again', async () => {
    chargedOrder()
    notAnswered('order_payments')
    await act('refund')

    const res = await act('refund')

    expect(res.status).toBe(200)
    expect(world.calls).toEqual(['tilopay:refund', 'credit-note'])
    expect(order().status).toBe('refunded')
  })

  // "Reintentar" reads the order once more to show it. The run is over by then.
  it('answers that "Reintentar" worked when only the read after the run was not answered', async () => {
    seedGiftCardOrder(
      { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z', failure_code: 'posting_failed' },
      { status: 'captured', tilopay_tpt: '6590904' }
    )
    // The action reads the order, the run reads it seven times (at its start, before the total check,
    // the invoice, the sale, the gift cards and the receipt, and at its end), and the action reads it again.
    notAnswered('orders', 9)

    const res = await retry()

    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    expect(order().status).toBe('fulfilled')
    expect(world.rowReadsAnswered.orders).toEqual([])
  })
})

// Gift card staff locked to a branch (the front desks). Online sales are
// recorded at the branch the shop's setting names, and only that branch's desk
// works on them: it runs an order again, and leaves to administration whatever
// moves money or rests on what the Tilopay portal shows.
describe('POST /api/admin/orders/[id] by gift card staff locked to a branch', () => {
  /** Seed the order first: the seeds replace every table. */
  const asDeskOf = (branch: 'cde' | 'sf') => {
    who.ctx = { email: 'desk@example.com', locationConfigId: `cfg-${branch}` }
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ]
    // The shop records its sales at San Francisco (2), and so the order,
    // which holds only a gift card, was recorded there.
    world.tables.gc_shop_settings = [{ ...(world.tables.gc_shop_settings?.[0] ?? { id: 1 }), default_mindbody_location_id: 2 }]
    order().location_id = 2
  }
  const paidAndUnfinished = () =>
    seedGiftCardOrder(
      { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z', failure_code: 'posting_failed' },
      { status: 'captured', tilopay_tpt: '6590904' }
    )
  const finished = () =>
    seedGiftCardOrder(
      { status: 'fulfilled', captured_at: '2026-12-02T20:31:05.000Z', fulfilled_at: '2026-12-02T20:31:09.000Z' },
      { status: 'captured', tilopay_tpt: '6590905' }
    )

  it('lets the desk of the branch the sales are recorded at run a paid order again', async () => {
    paidAndUnfinished()
    asDeskOf('sf')

    const res = await retry()

    expect(res.status).toBe(200)
    expect(world.calls).toContain('giftcard:issue MO-0004AB-G1')
    expect(order().status).toBe('fulfilled')
  })

  it('refuses that desk a refund, and asks Tilopay for nothing', async () => {
    finished()
    asDeskOf('sf')

    const res = await act('refund')

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/administración/)
    expect(world.calls).toEqual([])
    expect(order().status).toBe('fulfilled')
    expect(world.tables.order_payments[0].status).toBe('captured')
  })

  it('refuses that desk the note that a refund was recorded in Mindbody: the whole refund is administration\'s', async () => {
    seedGiftCardOrder(
      { status: 'refunded', pos_refund_required: true, pos_refund_done_at: null },
      { status: 'refunded', tilopay_tpt: '6590906' }
    )
    asDeskOf('sf')

    const res = await act('pos_refund_done')

    expect(res.status).toBe(403)
    expect(order().pos_refund_done_at).toBeNull()
  })

  it.each(['void', 'capture', 'hold_released', 'charge_confirmed', 'close_uncharged', 'no_charge_confirmed'])(
    'refuses that desk "%s"',
    async (action) => {
      finished()
      asDeskOf('sf')

      const res = await act(action)

      expect(res.status).toBe(403)
      expect(world.calls).toEqual([])
      expect(order().status).toBe('fulfilled')
    }
  )

  // The desk of the other branch looks the online sales up for a customer who
  // calls, and does nothing to them: not even what the shop branch's desk may.
  it.each([
    'retry', 'capture', 'void', 'refund', 'pos_refund_done', 'hold_released', 'charge_confirmed',
    'card_value_checked', 'close_uncharged', 'no_charge_confirmed', 'something_new',
  ])('refuses the desk of the other branch "%s", says it only looks, and leaves everything as it was', async (action) => {
    paidAndUnfinished()
    asDeskOf('cde')
    const before = JSON.stringify(world.tables)

    const res = await act(action)

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/solo puede consultar/)
    // Nothing asked of Tilopay or Mindbody, no card issued, no row written.
    expect(world.calls).toEqual([])
    expect(JSON.stringify(world.tables)).toBe(before)
  })

  it('refuses a desk whose branch is not known, and issues nothing', async () => {
    paidAndUnfinished()
    asDeskOf('cde')
    who.ctx = { email: 'desk@example.com', locationConfigId: 'cfg-gone' }

    const res = await retry()

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/no tiene acceso a las ventas online/)
    expect(world.calls).toEqual([])
    expect(order().status).toBe('captured')
  })

  it('does nothing, and says so, when the access could not be checked', async () => {
    paidAndUnfinished()
    asDeskOf('sf')
    world.failedReads = ['gc_shop_settings']

    const res = await retry()

    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/No se pudo comprobar/)
    expect(world.calls).toEqual([])
    expect(order().status).toBe('captured')
  })

  it('refuses that desk an order recorded at the other branch, and runs nothing', async () => {
    paidAndUnfinished()
    asDeskOf('sf')
    order().location_id = 1

    const res = await retry()

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/otra sucursal/)
    expect(world.calls).toEqual([])
    expect(order().status).toBe('captured')
  })
})
