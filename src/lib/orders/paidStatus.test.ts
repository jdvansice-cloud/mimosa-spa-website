import { describe, it, expect } from 'vitest'
import { ATTENTION_FILTER, canRetryOrder, currentFailure, failureIsOver, isPaymentClaimed, needsAttention } from './paidStatus'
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
    ['a lost slot whose hold was released', 'cancelled', 'slot_lost_voided'],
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

  it('agrees with the filter the list sends to the database', async () => {
    const orders = cases.map(([status, failure_code], i) => ({ id: `o${i}`, status, failure_code }))
    const { data } = await fakeSupabase({ orders }).from('orders').select('id').or(ATTENTION_FILTER)
    expect((data ?? []).map((o) => o.id)).toEqual(orders.filter(needsAttention).map((o) => o.id))
  })
})
