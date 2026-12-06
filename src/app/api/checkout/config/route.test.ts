import { describe, it, expect, vi } from 'vitest'

// What the booking widget and the checkout page are told about the online
// discount. It must be what POST /api/checkout will really take off.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}))

vi.mock('@/lib/orders/pipeline', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  return { ordersAdminClient: () => fakeSupabase(state.tables) }
})

import { GET } from './route'

const configWith = async (site: Record<string, unknown>) => {
  state.tables = {
    checkout_settings: [{ id: 1, checkout_enabled: true, services_enabled: true }],
    site_settings: [site],
  }
  return (await GET()).json()
}

describe('GET /api/checkout/config', () => {
  it('tells the stored online discount', async () => {
    const config = await configWith({ online_discount_active: true, online_discount_percent: 15 })

    expect(config).toMatchObject({ onlineDiscountActive: true, onlineDiscountPercent: 15 })
  })

  it.each([150, -10])('tells 0 when the stored percent is %s, which checkout would not take off', async (stored) => {
    const config = await configWith({ online_discount_active: true, online_discount_percent: stored })

    expect(config.onlineDiscountPercent).toBe(0)
  })
})
