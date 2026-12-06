import { describe, it, expect, vi, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { attentionFilterFor, openHoldOrderIds, valueMismatchOrderIds } from './attentionQuery'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'

afterEach(() => vi.restoreAllMocks())

const lostSlot = (id: string) => ({ id, status: 'cancelled', failure_code: 'slot_lost_voided' })
const card = (order_id: string, status: string) => ({ order_id, kind: 'tilopay', status })

describe('openHoldOrderIds: lost slots whose card hold is not recorded as released', () => {
  it('finds the ones whose release failed or was never attempted, and no other order', async () => {
    const db = fakeSupabase({
      orders: [
        lostSlot('refused'),
        lostSlot('never-tried'),
        lostSlot('released'),
        lostSlot('gift-card-only'),
        { id: 'declined', status: 'expired', failure_code: 'auth_declined' },
        { id: 'waiting-capture', status: 'authorized', failure_code: null },
        { id: 'voided-by-staff', status: 'cancelled', failure_code: null },
      ],
      order_payments: [
        card('refused', 'failed'),
        card('never-tried', 'pending'),
        card('released', 'voided'),
        { order_id: 'gift-card-only', kind: 'gift_card', status: 'pending' },
        card('declined', 'failed'),
        card('waiting-capture', 'authorized'),
        card('voided-by-staff', 'voided'),
      ],
    })

    expect(await openHoldOrderIds(db)).toEqual(['refused', 'never-tried'])
  })
})

describe('attentionFilterFor: the complete "necesitan atención" filter', () => {
  it('names the orders with a hold to release', async () => {
    const db = fakeSupabase({ orders: [lostSlot('refused')], order_payments: [card('refused', 'failed')] })

    expect(await attentionFilterFor(db)).toContain('id.in.(refused)')
  })

  it('has no empty id list when no hold is open (PostgREST rejects "in.()")', async () => {
    const db = fakeSupabase({ orders: [lostSlot('released')], order_payments: [card('released', 'voided')] })

    expect(await attentionFilterFor(db)).not.toContain('id.in')
  })

  // The paid orders that are stuck must still be listed when this one lookup fails.
  it('still returns the rest of the filter, and says so in the log, when the lookup fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = {
      from: () => {
        const q = {
          select: () => q, eq: () => q, in: () => q,
          then: (resolve: (v: { data: null; error: { message: string } }) => unknown) =>
            Promise.resolve({ data: null, error: { message: 'relationship not found' } }).then(resolve),
        }
        return q
      },
    } as unknown as SupabaseClient

    const filter = await attentionFilterFor(failing)

    expect(filter).toContain('status.in.(authorized,booked,captured,posted,invoiced)')
    expect(filter).not.toContain('id.in')
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('ALARM'), 'relationship not found')
  })
})

describe('valueMismatchOrderIds: purchases with a card issued in Mindbody for another value', () => {
  const note = 'Valor distinto: la tarjeta MO000012 dice 230.05 y Mindbody la emitió por 200.00 (gift card 10121)'
  it('finds the orders of the cards that carry the note, and no other', async () => {
    const db = fakeSupabase({
      orders: [{ id: 'o1', order_number: 'MO-0007AB' }, { id: 'o2', order_number: 'MO-0007AC' }, { id: 'o3', order_number: 'MO-0007AD' }],
      gc_orders: [
        { order_number: 'MO-0007AB-G1', mindbody_error: note },
        { order_number: 'MO-0007AB-G2', mindbody_error: note },
        { order_number: 'MO-0007AC-G1', mindbody_error: 'No Mindbody GC product mapped' },
        { order_number: 'MO-0007AD-G1', mindbody_error: null },
      ],
    })
    expect(await valueMismatchOrderIds(db)).toEqual(['o1'])
  })
  it('has no orders to add when no card carries the note', async () => {
    expect(await valueMismatchOrderIds(fakeSupabase({ orders: [{ id: 'o1', order_number: 'MO-0007AB' }], gc_orders: [] }))).toEqual([])
  })
})
