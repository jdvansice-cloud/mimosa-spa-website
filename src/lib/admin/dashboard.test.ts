import { describe, it, expect, vi } from 'vitest'
import { world } from '@/lib/testing/orderPipelineWorld'

// The real dashboard query against an in-memory database (lib/testing/fakeSupabase.ts).
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/kpis/queries', () => ({ getKpis: async () => null }))

import { getDashboardData } from './dashboard'

describe('the dashboard\'s "pedidos requieren atención" count', () => {
  it('counts the orders the order list counts: money behind them and something left to do, never a declined card', async () => {
    world.tables = {
      orders: [
        // Counted.
        { id: 'a', status: 'captured', failure_code: 'posting_failed' }, // charged, gift card not issued
        { id: 'b', status: 'posted', failure_code: null }, // charged, the run died after the sale
        { id: 'c', status: 'fulfilled', failure_code: 'invoice_failed' }, // finished, invoice still owed
        { id: 'h', status: 'refunded', failure_code: null, pos_refund_required: true, pos_refund_done_at: null }, // refund to record in Mindbody
        { id: 'i', status: 'cancelled', failure_code: 'slot_lost_voided' }, // lost slot, hold not released
        // Not counted.
        { id: 'd', status: 'expired', failure_code: 'auth_declined' }, // card declined, order expired
        { id: 'e', status: 'totals_verified', failure_code: 'auth_declined' }, // card declined
        { id: 'f', status: 'fulfilled', failure_code: 'posting_failed' }, // finished on a later attempt
        { id: 'g', status: 'fulfilled', failure_code: null },
        { id: 'j', status: 'cancelled', failure_code: 'slot_lost_voided' }, // lost slot, hold released
        { id: 'k', status: 'refunded', failure_code: null, pos_refund_required: true, pos_refund_done_at: '2026-12-02T21:00:00.000Z' },
      ],
      order_payments: [
        { order_id: 'i', kind: 'tilopay', status: 'failed' },
        { order_id: 'j', kind: 'tilopay', status: 'voided' },
        { order_id: 'd', kind: 'tilopay', status: 'failed' },
        { order_id: 'e', kind: 'tilopay', status: 'failed' },
      ],
      gift_cards: [],
    }

    const { attention } = await getDashboardData()

    expect(attention.ordersNeedingAttention).toBe(5)
  })
})
