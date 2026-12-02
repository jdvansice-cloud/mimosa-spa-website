import { describe, it, expect } from 'vitest'
import { ATTENTION_FILTER, canRetryOrder, isPaymentClaimed, needsAttention } from './paidStatus'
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
})

describe('needsAttention: what the admin list counts and filters as "necesitan atención"', () => {
  const cases: Array<[status: string, failure_code: string | null, expected: boolean]> = [
    ['authorized', null, true],
    ['booked', null, true],
    ['captured', null, true],
    ['posted', null, true],
    ['invoiced', null, true],
    ['fulfilled', null, false],
    ['fulfilled', 'invoice_failed', true],
    ['totals_verified', null, false],
    ['totals_verified', 'auth_declined', true],
    ['cancelled', 'slot_lost_voided', true],
    ['expired', null, false],
    ['refunded', null, false],
    ['draft', null, false],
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
