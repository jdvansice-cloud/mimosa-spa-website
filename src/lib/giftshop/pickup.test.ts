import { describe, it, expect } from 'vitest'
import { pickupState, mayDoPickupAction, isStale, type PickupAction, type PickupRow } from './pickup'

const ALL: PickupAction[] = ['ready', 'delivered', 'undo', 'resend_notice', 'print_options']
const base: PickupRow = {
  pickup_config_id: 'cfg-sf',
  pickup_ready_at: null,
  pickup_delivered_at: null,
  order_status: 'fulfilled',
  refunded: false,
}
const lista: PickupRow = { ...base, pickup_ready_at: '2026-12-05T10:00:00Z' }
const entregada: PickupRow = { ...lista, pickup_delivered_at: '2026-12-06T10:00:00Z' }
const desk = { locationConfigId: 'cfg-sf' }
const otherDesk = { locationConfigId: 'cfg-cde' }
const admin = { locationConfigId: null }
const allowed = (ctx: { locationConfigId: string | null }, r: PickupRow) =>
  ALL.filter((a) => mayDoPickupAction(ctx, r, a))

describe('pickupState', () => {
  it('derives the state from the timestamps', () => {
    expect(pickupState(base)).toBe('por_preparar')
    expect(pickupState(lista)).toBe('lista')
    expect(pickupState(entregada)).toBe('entregada')
  })
  it('counts a delivery as delivered even when ready was never stamped', () => {
    expect(pickupState({ ...base, pickup_delivered_at: '2026-12-06T10:00:00Z' })).toBe('entregada')
  })
})

describe('mayDoPickupAction', () => {
  it('follows the state', () => {
    expect(allowed(desk, base)).toEqual(['ready', 'print_options'])
    expect(allowed(desk, lista)).toEqual(['delivered', 'undo', 'resend_notice', 'print_options'])
    expect(allowed(desk, entregada)).toEqual(['undo'])
  })
  it('lets a desk act only on its own branch rows', () => {
    for (const r of [base, lista, entregada]) expect(allowed(otherDesk, r)).toEqual([])
  })
  it('lets a full admin act on any branch, by state', () => {
    expect(allowed(admin, { ...base, pickup_config_id: 'cfg-cde' })).toEqual(['ready', 'print_options'])
  })
  it('treats a row without a pick-up branch as no pick-up, for everyone', () => {
    expect(allowed(admin, { ...base, pickup_config_id: null })).toEqual([])
    expect(allowed(desk, { ...base, pickup_config_id: null })).toEqual([])
    expect(allowed(otherDesk, { ...base, pickup_config_id: null })).toEqual([])
  })
  it('treats an empty branch id as a full admin', () => {
    expect(mayDoPickupAction({ locationConfigId: '' }, base, 'ready')).toBe(true)
  })
  it('blocks a desk on a refunded purchase and leaves it to a full admin', () => {
    expect(allowed(desk, { ...base, refunded: true })).toEqual([])
    expect(allowed(desk, { ...lista, order_status: 'refunded' })).toEqual([])
    expect(allowed(admin, { ...base, refunded: true })).toEqual(['ready', 'print_options'])
    expect(allowed(admin, { ...lista, order_status: 'refunded', refunded: true })).toContain('delivered')
  })
  it('lets a full admin undo a refunded delivered row, not a desk', () => {
    const r = { ...entregada, refunded: true, order_status: 'refunded' }
    expect(mayDoPickupAction(admin, r, 'undo')).toBe(true)
    expect(mayDoPickupAction(desk, r, 'undo')).toBe(false)
  })
  it('acts only on a paid purchase with the card issued', () => {
    for (const s of ['paid', 'fulfilled', 'captured', 'posted', 'invoiced']) {
      expect(mayDoPickupAction(desk, { ...base, order_status: s }, 'ready')).toBe(true)
    }
    for (const s of ['draft', 'totals_verified', 'authorized', 'booked', 'expired', 'cancelled', 'pending', '']) {
      expect(allowed(desk, { ...base, order_status: s })).toEqual([])
      expect(allowed(admin, { ...base, order_status: s })).toEqual([])
    }
  })
})

describe('isStale', () => {
  const paid = '2026-12-01T12:00:00Z'
  const row = { ...base, paid_at: paid }
  const at = (ms: number) => new Date(Date.parse(paid) + ms)
  const DAY = 24 * 60 * 60 * 1000
  const MIN = 60 * 1000
  it('is false just under 3 days and true just over', () => {
    expect(isStale(row, at(3 * DAY - MIN))).toBe(false)
    expect(isStale(row, at(3 * DAY + MIN))).toBe(true)
  })
  it('is false at exactly 3 days', () => {
    expect(isStale(row, at(3 * DAY))).toBe(false)
  })
  it('is false for a refunded or unpaid purchase', () => {
    expect(isStale({ ...row, refunded: true }, at(10 * DAY))).toBe(false)
    expect(isStale({ ...row, order_status: 'refunded' }, at(10 * DAY))).toBe(false)
    for (const s of ['draft', 'authorized', 'expired', 'cancelled', 'pending']) {
      expect(isStale({ ...row, order_status: s }, at(10 * DAY))).toBe(false)
    }
  })
  it('is false for any state other than por_preparar', () => {
    expect(isStale({ ...lista, paid_at: paid }, at(10 * DAY))).toBe(false)
    expect(isStale({ ...entregada, paid_at: paid }, at(10 * DAY))).toBe(false)
  })
  it('is false for an unparseable paid_at', () => {
    expect(isStale({ ...base, paid_at: 'nope' }, at(10 * DAY))).toBe(false)
  })
})
