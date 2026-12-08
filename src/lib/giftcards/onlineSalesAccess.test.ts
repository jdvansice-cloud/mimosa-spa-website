import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { mayDoOnlineSalesAction, onlineSalesAccess, onlineSalesScope } from './onlineSalesAccess'

// Mindbody branches: 1 = Costa del Este, 2 = San Francisco. The online shop
// records its sales at the branch its settings name.
const tables = (shopBranch: number | null = 2): FakeTables => ({
  gift_card_serial_config: [
    { id: 'cfg-cde', mindbody_location_id: 1, location_name: 'Costa del Este' },
    { id: 'cfg-sf', mindbody_location_id: 2, location_name: 'San Francisco' },
  ],
  gc_shop_settings: shopBranch === null ? [] : [{ id: 1, default_mindbody_location_id: shopBranch }],
})

describe('onlineSalesAccess', () => {
  it('is full for an admin with no branch lock, without asking the database', async () => {
    const neverAsked = fakeSupabase(tables(), { readFails: () => true })

    expect(await onlineSalesAccess(neverAsked, null)).toBe('full')
    expect(await onlineSalesAccess(neverAsked, undefined)).toBe('full')
  })

  it('is branch for staff locked to the branch the shop records its sales at', async () => {
    expect(await onlineSalesAccess(fakeSupabase(tables()), 'cfg-sf')).toBe('branch')
  })

  // Customers call either spa about what they bought on the site.
  it('is view for staff of the other branch: it looks the sales up and changes nothing', async () => {
    expect(await onlineSalesAccess(fakeSupabase(tables()), 'cfg-cde')).toBe('view')
  })

  it('follows the shop setting when the sales move to the other branch', async () => {
    const db = fakeSupabase(tables(1))

    expect(await onlineSalesAccess(db, 'cfg-cde')).toBe('branch')
    expect(await onlineSalesAccess(db, 'cfg-sf')).toBe('view')
  })

  it('is none for a lock that points at no branch, and when the shop names none', async () => {
    expect(await onlineSalesAccess(fakeSupabase(tables()), 'cfg-gone')).toBe('none')
    expect(await onlineSalesAccess(fakeSupabase(tables(null)), 'cfg-sf')).toBe('none')
  })

  // Not answered is neither yes nor no: the caller decides what to show.
  it('throws when the branch or the shop setting could not be read', async () => {
    const branchNotRead = fakeSupabase(tables(), { readFails: (table) => table === 'gift_card_serial_config' })
    const shopNotRead = fakeSupabase(tables(), { readFails: (table) => table === 'gc_shop_settings' })

    await expect(onlineSalesAccess(branchNotRead, 'cfg-sf')).rejects.toThrow(/could not be checked/)
    await expect(onlineSalesAccess(shopNotRead, 'cfg-sf')).rejects.toThrow(/could not be checked/)
  })
})

describe('mayDoOnlineSalesAction', () => {
  it('lets a full admin do everything', () => {
    for (const action of ['retry', 'refund', 'void', 'close_uncharged']) {
      expect(mayDoOnlineSalesAction('full', 'order', action)).toBe(true)
    }
    expect(mayDoOnlineSalesAction('full', 'card', 'mark_paid')).toBe(true)
  })

  it('lets branch staff run an order again and confirm what they did in Mindbody', () => {
    for (const action of ['retry', 'card_value_checked']) {
      expect(mayDoOnlineSalesAction('branch', 'order', action)).toBe(true)
    }
    for (const action of ['resend', 'retry_mindbody']) {
      expect(mayDoOnlineSalesAction('branch', 'card', action)).toBe(true)
    }
  })

  it('keeps for administration what moves money or rests on the payment portal', () => {
    for (const action of ['refund', 'void', 'capture', 'hold_released', 'charge_confirmed', 'close_uncharged', 'no_charge_confirmed']) {
      expect(mayDoOnlineSalesAction('branch', 'order', action)).toBe(false)
    }
    expect(mayDoOnlineSalesAction('branch', 'card', 'mark_paid')).toBe(false)
  })

  it('keeps the whole refund for administration, the note that it was recorded in Mindbody included', () => {
    expect(mayDoOnlineSalesAction('branch', 'order', 'pos_refund_done')).toBe(false)
    expect(mayDoOnlineSalesAction('full', 'order', 'pos_refund_done')).toBe(true)
  })

  it('refuses branch staff an action it does not know, and everyone else everything', () => {
    expect(mayDoOnlineSalesAction('branch', 'order', 'something_new')).toBe(false)
    expect(mayDoOnlineSalesAction('none', 'order', 'retry')).toBe(false)
    expect(mayDoOnlineSalesAction('none', 'card', 'resend')).toBe(false)
  })

  // The other branch's desk looks the sales up for a customer. Not even what
  // the shop branch's desk may do.
  it('refuses the desk that only looks every action of both screens', () => {
    const order = [
      'retry', 'capture', 'void', 'refund', 'pos_refund_done', 'hold_released', 'charge_confirmed',
      'card_value_checked', 'close_uncharged', 'no_charge_confirmed', 'something_new',
    ]
    for (const action of order) {
      expect(mayDoOnlineSalesAction('view', 'order', action), action).toBe(false)
    }
    for (const action of ['resend', 'retry_mindbody', 'mark_paid', 'something_new']) {
      expect(mayDoOnlineSalesAction('view', 'card', action), action).toBe(false)
    }
  })
})

// The desk works on the sales of its own branch: the scope names it, so the
// lists and the actions can keep to it.
describe('onlineSalesScope', () => {
  it('names the branch of the desk that manages the online sales', async () => {
    expect(await onlineSalesScope(fakeSupabase(tables()), 'cfg-sf')).toEqual({ access: 'branch', locationId: 2 })
    expect(await onlineSalesScope(fakeSupabase(tables(1)), 'cfg-cde')).toEqual({ access: 'branch', locationId: 1 })
  })

  // The desk that only looks is not kept to a branch: it sees every sale.
  it('names no branch for a full admin, nor for the other desk', async () => {
    expect(await onlineSalesScope(fakeSupabase(tables()), null)).toEqual({ access: 'full' })
    expect(await onlineSalesScope(fakeSupabase(tables()), 'cfg-cde')).toEqual({ access: 'view' })
  })

  it('gives nothing to a lock that points at no branch, nor to any desk while the shop names no branch', async () => {
    expect(await onlineSalesScope(fakeSupabase(tables()), 'cfg-gone')).toEqual({ access: 'none' })
    expect(await onlineSalesScope(fakeSupabase(tables(null)), 'cfg-cde')).toEqual({ access: 'none' })
  })
})
