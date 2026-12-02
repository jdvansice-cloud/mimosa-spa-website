import { describe, it, expect, vi } from 'vitest'
import { world } from '@/lib/testing/orderPipelineWorld'

// The real dashboard query against an in-memory database (lib/testing/fakeSupabase.ts).
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/kpis/queries', () => ({ getKpis: async () => null }))

import { getDashboardData } from './dashboard'
import { needsAttention } from '@/lib/orders/paidStatus'

describe('the dashboard\'s "pedidos requieren atención" count', () => {
  it('counts the orders the order list counts: paid and not done, never a declined card', async () => {
    const orders = [
      { id: 'a', status: 'captured', failure_code: 'posting_failed' }, // charged, gift card not issued
      { id: 'b', status: 'posted', failure_code: null }, // charged, the run died after the sale
      { id: 'c', status: 'fulfilled', failure_code: 'invoice_failed' }, // finished, invoice still owed
      { id: 'd', status: 'expired', failure_code: 'auth_declined' }, // card declined, order expired
      { id: 'e', status: 'totals_verified', failure_code: 'auth_declined' }, // card declined
      { id: 'f', status: 'fulfilled', failure_code: 'posting_failed' }, // finished on a later attempt
      { id: 'g', status: 'fulfilled', failure_code: null },
    ]
    world.tables = { orders, gift_cards: [] }

    const { attention } = await getDashboardData()

    expect(attention.ordersNeedingAttention).toBe(3)
    expect(attention.ordersNeedingAttention).toBe(orders.filter(needsAttention).length)
  })
})
