import { describe, it, expect } from 'vitest'
import { deliveryPlan } from './deliveryPlan'

describe('deliveryPlan', () => {
  const fresh = { email_sent_at: null, receipt_sent_at: null }
  it('immediate order: gift and receipt together', () => {
    expect(deliveryPlan(fresh)).toEqual({ sendGift: true, sendReceipt: true })
  })
  it('scheduled order at purchase: receipt now, gift waits', () => {
    expect(deliveryPlan(fresh, { receiptOnly: true })).toEqual({ sendGift: false, sendReceipt: true })
  })
  it('scheduled order on its date: only the gift', () => {
    expect(deliveryPlan({ email_sent_at: null, receipt_sent_at: '2026-12-01T15:00:00Z' })).toEqual({ sendGift: true, sendReceipt: false })
  })
  it('re-run after everything went out: nothing', () => {
    const done = { email_sent_at: '2026-12-01T15:00:00Z', receipt_sent_at: '2026-12-01T15:00:00Z' }
    expect(deliveryPlan(done)).toEqual({ sendGift: false, sendReceipt: false })
    expect(deliveryPlan(done, { receiptOnly: true })).toEqual({ sendGift: false, sendReceipt: false })
  })
  it('admin resend (email_sent_at cleared): the gift again, not the receipt', () => {
    expect(deliveryPlan({ email_sent_at: null, receipt_sent_at: '2026-12-01T15:00:00Z' })).toEqual({ sendGift: true, sendReceipt: false })
  })
  it('card bought through the bag: never its own receipt, at purchase or on its date', () => {
    expect(deliveryPlan(fresh, { orderLevelReceipt: true })).toEqual({ sendGift: true, sendReceipt: false })
    expect(deliveryPlan(fresh, { orderLevelReceipt: true, receiptOnly: true })).toEqual({ sendGift: false, sendReceipt: false })
  })
  it('a forced copy always sends, even for a bag card whose receipt already went', () => {
    const done = { email_sent_at: '2026-12-01T15:00:00Z', receipt_sent_at: '2026-12-01T15:00:00Z' }
    expect(deliveryPlan(done, { orderLevelReceipt: true, forceReceipt: true })).toEqual({ sendGift: false, sendReceipt: true })
  })
  it('row without the column (migration pending): legacy rule, no duplicate receipt on a delivered order', () => {
    expect(deliveryPlan({ email_sent_at: '2026-12-01T15:00:00Z' })).toEqual({ sendGift: false, sendReceipt: false })
    expect(deliveryPlan({ email_sent_at: null })).toEqual({ sendGift: true, sendReceipt: true })
  })
})
