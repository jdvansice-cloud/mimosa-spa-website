import { describe, it, expect } from 'vitest'
import {
  attentionFilter, canRetryOrder, captureUnconfirmed, currentFailure, failureIsOver, holdNotReleased, isPaymentClaimed, needsAttention,
  posRefundPending, refundQuestion,
} from './paidStatus'
import { attentionFilterFor } from './attentionQuery'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'

describe('isPaymentClaimed', () => {
  it.each(['authorized', 'booked', 'captured', 'posted', 'invoiced', 'fulfilled'])(
    'is true for %s: the order only gets there after its payment was claimed',
    (status) => expect(isPaymentClaimed(status)).toBe(true)
  )

  it.each(['draft', 'totals_verified', 'expired', 'cancelled', 'refunded', 'something_new', '', null, undefined])(
    'is false for %s',
    (status) => expect(isPaymentClaimed(status)).toBe(false)
  )
})

describe('canRetryOrder: when the admin list offers "Reintentar"', () => {
  it.each([
    ['a declined card', 'totals_verified', 'auth_declined'],
    ['an abandoned checkout', 'totals_verified', null],
    ['a draft', 'draft', null],
    ['an expired order that was declined', 'expired', 'auth_declined'],
    ['does not count a lost slot whose hold was released', 'cancelled', 'slot_lost_voided'],
    ['a refunded order with an old failure', 'refunded', 'posting_failed'],
  ])('is not offered for %s', (_what, status, failure_code) => {
    expect(canRetryOrder({ status, failure_code })).toBe(false)
  })

  it.each([
    ['authorized and stopped there', 'authorized', null],
    ['booked and stopped there', 'booked', null],
    ['charged and stopped there', 'captured', null],
    ['booked, capture failed', 'booked', 'capture_failed'],
    ['charged, gift card not issued', 'captured', 'posting_failed'],
    ['posted to Mindbody, gift card not issued', 'posted', 'posting_failed'],
    ['finished, invoice failed', 'fulfilled', 'invoice_failed'],
    // Not finished, and nothing recorded why: the run died part-way.
    ['posted to Mindbody and stopped there', 'posted', null],
    ['invoiced and stopped there', 'invoiced', null],
  ])('is offered for a paid order that is %s', (_what, status, failure_code) => {
    expect(canRetryOrder({ status, failure_code })).toBe(true)
  })

  it('is not offered for a finished order with nothing wrong', () => {
    expect(canRetryOrder({ status: 'fulfilled', failure_code: null })).toBe(false)
  })

  // MO-0003F8: the gift cards could not be issued on the first attempt and
  // were on the next one. The order is complete; there is nothing to run again.
  it.each(['posting_failed', 'capture_failed', 'auth_declined'])(
    'is not offered for a finished order that still carries %s from an earlier attempt',
    (failure_code) => expect(canRetryOrder({ status: 'fulfilled', failure_code })).toBe(false)
  )
})

describe('canRetryOrder and what only a person can settle', () => {
  it('is not offered for a refund still to be recorded in Mindbody: the pipeline cannot do that', () => {
    expect(canRetryOrder({ status: 'refunded', failure_code: null, pos_refund_required: true, pos_refund_done_at: null })).toBe(false)
  })

  it('is not offered for a lost slot whose hold was not released: running the order again would not release it', () => {
    expect(canRetryOrder({
      status: 'cancelled', failure_code: 'slot_lost_voided', payments: [{ kind: 'tilopay', status: 'failed' }],
    })).toBe(false)
  })
})

describe('posRefundPending: the card was refunded and Mindbody does not know yet', () => {
  it('is true until staff confirm they recorded the refund at the POS', () => {
    expect(posRefundPending({ pos_refund_required: true, pos_refund_done_at: null })).toBe(true)
  })

  it.each([
    ['staff confirmed it', { pos_refund_required: true, pos_refund_done_at: '2026-12-02T21:00:00.000Z' }],
    ['the order had no sale in Mindbody to refund', { pos_refund_required: false, pos_refund_done_at: null }],
    ['the order was never refunded', {}],
  ])('is false when %s', (_what, o) => expect(posRefundPending(o)).toBe(false))
})

describe('holdNotReleased: the slot was lost and the hold on the card is still there', () => {
  const lostSlot = { status: 'cancelled', failure_code: 'slot_lost_voided' }
  const card = (status: string) => [{ kind: 'tilopay', status }]

  it.each([
    ['Tilopay refused to release it', 'failed'],
    ['the release was never attempted (card row still pending)', 'pending'],
    ['the release was never recorded', 'authorized'],
  ])('is true when %s', (_what, status) => {
    expect(holdNotReleased({ ...lostSlot, payments: card(status) })).toBe(true)
  })

  it('is false once the hold was released', () => {
    expect(holdNotReleased({ ...lostSlot, payments: card('voided') })).toBe(false)
  })

  it('is false for a lost slot paid entirely by gift card: there is no hold', () => {
    expect(holdNotReleased({ ...lostSlot, payments: [{ kind: 'gift_card', status: 'pending' }] })).toBe(false)
    expect(holdNotReleased({ ...lostSlot, payments: [] })).toBe(false)
    expect(holdNotReleased(lostSlot)).toBe(false)
  })

  // A declined card leaves the same `failed` card row. Nothing was ever held.
  it.each([
    ['a declined card', 'totals_verified', 'auth_declined', 'failed'],
    ['a declined card on an expired order', 'expired', 'auth_declined', 'failed'],
    ['an abandoned checkout', 'expired', null, 'pending'],
    ['an order waiting for its capture', 'authorized', null, 'authorized'],
    ['a booked order whose capture failed', 'booked', 'capture_failed', 'failed'],
  ])('is false for %s', (_what, status, failure_code, cardStatus) => {
    expect(holdNotReleased({ status, failure_code, payments: card(cardStatus) })).toBe(false)
  })
})

describe('captureUnconfirmed: a capture that did not come back approved, which Tilopay may have made', () => {
  const failedCapture = { status: 'booked', failure_code: 'capture_failed', captured_at: null }
  const card = (status: string) => [{ kind: 'tilopay', status }]

  it.each([
    ['Tilopay refused the capture', 'failed'],
    ['the capture got no answer (card row untouched)', 'authorized'],
    ['the card row was never updated', 'pending'],
  ])('is true when %s', (_what, status) => {
    expect(captureUnconfirmed({ ...failedCapture, payments: card(status) })).toBe(true)
  })

  it('is false once the order says it was charged: running it again finishes it without Tilopay', () => {
    expect(captureUnconfirmed({ ...failedCapture, captured_at: '2026-12-02T20:31:05.000Z', payments: card('failed') })).toBe(false)
  })

  // Marking these as charged would complete an order with no money behind it.
  it.each([
    ['a booked order with no failed capture', 'booked', null, 'authorized'],
    ['an order waiting for its booking', 'authorized', null, 'authorized'],
    ['a declined card', 'totals_verified', 'auth_declined', 'failed'],
    ['a lost slot whose hold was not released', 'cancelled', 'slot_lost_voided', 'failed'],
    ['a cancelled order that once failed to capture', 'cancelled', 'capture_failed', 'failed'],
    ['a refunded order that once failed to capture', 'refunded', 'capture_failed', 'refunded'],
    ['a failed capture whose hold was released since', 'booked', 'capture_failed', 'voided'],
    ['a failed capture whose card row says captured', 'booked', 'capture_failed', 'captured'],
  ])('is false for %s', (_what, status, failure_code, cardStatus) => {
    expect(captureUnconfirmed({ status, failure_code, captured_at: null, payments: card(cardStatus) })).toBe(false)
  })

  it('is false for an order with no card payment', () => {
    expect(captureUnconfirmed({ ...failedCapture, payments: [{ kind: 'gift_card', status: 'authorized' }] })).toBe(false)
    expect(captureUnconfirmed(failedCapture)).toBe(false)
  })
})

describe('currentFailure: the failure the admin list shows on an order', () => {
  it.each([
    ['a declined card', 'totals_verified', 'auth_declined'],
    ['a declined card on an order that then expired', 'expired', 'auth_declined'],
    ['a lost slot', 'cancelled', 'slot_lost_voided'],
    ['a refund after the sale could not be posted', 'refunded', 'posting_failed'],
    ['a capture that did not go through', 'booked', 'capture_failed'],
    ['a gift card that could not be issued', 'captured', 'posting_failed'],
    ['a finished order still missing its invoice', 'fulfilled', 'invoice_failed'],
  ])('is the recorded one for %s', (_what, status, failure_code) => {
    expect(currentFailure({ status, failure_code })).toBe(failure_code)
  })

  // `fulfilled` is only written once the money is in, the sale is posted and
  // every card is issued, so none of these can still be true of the order.
  it.each(['posting_failed', 'capture_failed', 'auth_declined', 'gc_balance_short', 'slot_lost_voided'])(
    'is none for a finished order that still carries %s from an earlier attempt',
    (failure_code) => expect(currentFailure({ status: 'fulfilled', failure_code })).toBeNull()
  )

  it('is none when nothing was recorded', () => {
    expect(currentFailure({ status: 'captured', failure_code: null })).toBeNull()
  })
})

describe('failureIsOver: when the admin list hides the error text an earlier attempt left', () => {
  it('is true for a finished order whose gift cards failed first and were issued later', () => {
    expect(failureIsOver({ status: 'fulfilled', failure_code: 'posting_failed' })).toBe(true)
  })

  it.each([
    ['a finished order still missing its invoice', 'fulfilled', 'invoice_failed'],
    ['a declined card', 'expired', 'auth_declined'],
    ['a paid order that is stuck', 'captured', 'posting_failed'],
    // "Tilopay approved this payment, staff were told" is written as a detail with no code.
    ['an order with a note for staff and no failure', 'totals_verified', null],
    ['a finished order with nothing recorded', 'fulfilled', null],
  ])('is false for %s', (_what, status, failure_code) => {
    expect(failureIsOver({ status, failure_code })).toBe(false)
  })
})

describe('needsAttention: what the admin list counts and filters as "necesitan atención"', () => {
  const cases: Array<[status: string, failure_code: string | null, expected: boolean]> = [
    // Paid and not finished: always, with or without a recorded failure.
    ['authorized', null, true],
    ['booked', null, true],
    ['booked', 'capture_failed', true],
    ['captured', null, true],
    ['captured', 'posting_failed', true],
    ['posted', null, true],
    ['posted', 'posting_failed', true],
    ['invoiced', null, true],
    // Finished: only while its invoice is still owed.
    ['fulfilled', null, false],
    ['fulfilled', 'invoice_failed', true],
    ['fulfilled', 'posting_failed', false],
    ['fulfilled', 'capture_failed', false],
    ['fulfilled', 'auth_declined', false],
    // No money behind the order: nothing for staff to do, whatever was recorded.
    ['draft', null, false],
    ['totals_verified', null, false],
    ['totals_verified', 'auth_declined', false],
    ['totals_verified', 'gc_balance_short', false],
    ['expired', null, false],
    ['expired', 'auth_declined', false],
    ['cancelled', null, false],
    ['cancelled', 'slot_lost_voided', false],
    ['refunded', null, false],
    ['refunded', 'posting_failed', false],
  ]

  it.each(cases)('%s with failure %s → %s', (status, failure_code, expected) => {
    expect(needsAttention({ status, failure_code })).toBe(expected)
  })

  // Not about the pipeline: two things only a person can settle.
  type More = { pos_refund_required?: boolean; pos_refund_done_at?: string | null; card?: string }
  const moreCases: Array<[what: string, status: string, failure_code: string | null, more: More, expected: boolean]> = [
    ['counts a refund still to record in Mindbody', 'refunded', null, { pos_refund_required: true, pos_refund_done_at: null }, true],
    ['does not count a refund already recorded in Mindbody', 'refunded', null, { pos_refund_required: true, pos_refund_done_at: '2026-12-02T21:00:00.000Z' }, false],
    ['does not count a refund with no sale in Mindbody', 'refunded', null, { pos_refund_required: false, card: 'refunded' }, false],
    ['counts a lost slot whose hold Tilopay did not release', 'cancelled', 'slot_lost_voided', { card: 'failed' }, true],
    ['counts a lost slot whose release was never attempted', 'cancelled', 'slot_lost_voided', { card: 'pending' }, true],
    ['does not count a lost slot whose hold was released', 'cancelled', 'slot_lost_voided', { card: 'voided' }, false],
    ['does not count a declined card (same failed card row)', 'totals_verified', 'auth_declined', { card: 'failed' }, false],
    ['does not count a declined card on an expired order', 'expired', 'auth_declined', { card: 'failed' }, false],
    ['does not count an abandoned checkout', 'expired', null, { card: 'pending' }, false],
    ['does not count a finished order', 'fulfilled', null, { card: 'captured' }, false],
    ['counts a paid order that is stuck', 'captured', 'posting_failed', { card: 'captured' }, true],
  ]
  const asOrder = (id: string, status: string, failure_code: string | null, { card, ...flags }: More = {}) => ({
    id, status, failure_code, ...flags,
    payments: card ? [{ order_id: id, kind: 'tilopay', status: card }] : [],
  })

  it.each(moreCases)('%s', (what, status, failure_code, more, expected) => {
    expect(needsAttention(asOrder('o', status, failure_code, more)), what).toBe(expected)
  })

  it('agrees with the filter the list and the dashboard send to the database', async () => {
    const orders = [
      ...cases.map(([status, failure_code], i) => asOrder(`a${i}`, status, failure_code)),
      ...moreCases.map(([, status, failure_code, more], i) => asOrder(`b${i}`, status, failure_code, more)),
    ]
    const db = fakeSupabase({
      orders: orders.map(({ payments: _payments, ...row }) => row),
      order_payments: orders.flatMap((o) => o.payments),
    })

    // What the tables above say counts, not what the function says: each side
    // is held to the same list, so the two cannot agree by both being wrong.
    const expected = [
      ...cases.flatMap(([, , counts], i) => (counts ? [`a${i}`] : [])),
      ...moreCases.flatMap(([, , , , counts], i) => (counts ? [`b${i}`] : [])),
    ]

    const { data } = await db.from('orders').select('id').or(await attentionFilterFor(db))

    expect((data ?? []).map((o) => o.id)).toEqual(expected)
    expect(orders.filter(needsAttention).map((o) => o.id)).toEqual(expected)
  })
})

describe('a card issued in Mindbody for another value', () => {
  const note = 'Valor distinto: la tarjeta MO000012 dice 230.05 y Mindbody la emitió por 200.00 (gift card 10121)'
  const finished = { status: 'fulfilled', failure_code: null }
  it('makes a finished order need attention', () => {
    expect(needsAttention({ ...finished, gift_card_children: [{ mindbody_error: null }, { mindbody_error: note }] })).toBe(true)
  })
  it('is not any other card note, and is not an order with no cards', () => {
    expect(needsAttention({ ...finished, gift_card_children: [{ mindbody_error: 'No Mindbody GC product mapped' }, { mindbody_error: null }] })).toBe(false)
    expect(needsAttention(finished)).toBe(false)
  })
  it('adds those orders to the database filter, with no empty id list', () => {
    expect(attentionFilter([], ['o9'])).toContain('id.in.(o9)')
    expect(attentionFilter(['o1'], ['o9'])).toContain('id.in.(o1,o9)')
    expect(attentionFilter([], [])).toBe(attentionFilter([]))
    expect(attentionFilter([], [])).not.toContain('id.in.')
  })
})

describe('refundQuestion', () => {
  const money = (c: number) => `$${(c / 100).toFixed(2)}`
  const reminder = '\n\nLuego debes anular la venta en Mindbody y emitir la nota de crédito.'
  const order = (over: Record<string, unknown> = {}) => ({
    order_number: 'MO-000123', buyer_name: 'Ana Prueba', buyer_email: 'ana@example.com', total_cents: 15000,
    payments: [{ kind: 'gift_card', amount_cents: 2160 }, { kind: 'tilopay', amount_cents: 12840 }],
    ...over,
  })
  it('names the amount charged to the card, the buyer and the order', () => {
    expect(refundQuestion(order(), money)).toBe(`¿Reembolsar $128.40 a Ana Prueba (MO-000123)?${reminder}`)
  })
  it('names the buyer by email when there is no name', () => {
    expect(refundQuestion(order({ buyer_name: null }), money)).toBe(`¿Reembolsar $128.40 a ana@example.com (MO-000123)?${reminder}`)
    expect(refundQuestion(order({ buyer_name: '  ' }), money)).toBe(`¿Reembolsar $128.40 a ana@example.com (MO-000123)?${reminder}`)
  })
  it('names only the order when there is neither name nor email', () => {
    expect(refundQuestion(order({ buyer_name: null, buyer_email: null }), money)).toBe(`¿Reembolsar $128.40 del pedido MO-000123?${reminder}`)
  })
  it('leaves the amount out when the order holds no card payment', () => {
    expect(refundQuestion(order({ payments: [] }), money)).toBe(`¿Reembolsar el pago de Ana Prueba (MO-000123)?${reminder}`)
    expect(refundQuestion(order({ payments: [], buyer_name: null, buyer_email: null }), money))
      .toBe(`¿Reembolsar el pago del pedido MO-000123?${reminder}`)
  })
})
