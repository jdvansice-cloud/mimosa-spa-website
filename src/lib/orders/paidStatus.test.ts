import { describe, it, expect } from 'vitest'
import { canRetryOrder, isPaymentClaimed } from './paidStatus'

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
  ])('is offered for a paid order that is %s', (_what, status, failure_code) => {
    expect(canRetryOrder({ status, failure_code })).toBe(true)
  })

  it.each(['posted', 'invoiced', 'fulfilled'])('is not offered for a %s order with nothing wrong', (status) => {
    expect(canRetryOrder({ status, failure_code: null })).toBe(false)
  })
})
