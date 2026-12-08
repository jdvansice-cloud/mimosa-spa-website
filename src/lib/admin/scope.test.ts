import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

// What the admin layout knows about the signed-in user, to draw the menu.

const state = vi.hoisted(() => ({
  userId: null as string | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  // A table the service client cannot read right now.
  notRead: null as string | null,
}))
vi.mock('@/lib/supabase/server', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: state.userId ? { id: state.userId } : null } }) },
      from: (table: string) => fake(state.tables as FakeTables).from(table),
    }),
  }
})
// gc_shop_settings is read with the service key: no signed-in user can read it.
vi.mock('@/lib/giftshop/data', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    giftshopAdminClient: () => fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead }),
  }
})

import { getAdminScope } from './scope'

beforeEach(() => {
  state.userId = null
  state.notRead = null
  state.tables = {
    profiles: [
      { id: 'owner', role: 'admin', gift_card_location_config_id: null },
      { id: 'desk-cde', role: 'admin', gift_card_location_config_id: 'cfg-cde' },
      { id: 'desk-sf', role: 'admin', gift_card_location_config_id: 'cfg-sf' },
      { id: 'manager', role: 'mobile_manager', gift_card_location_config_id: null },
    ],
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Costa del Este', mindbody_location_id: 1 },
      { id: 'cfg-sf', location_name: 'San Francisco', mindbody_location_id: 2 },
    ],
    gc_shop_settings: [{ id: 1, default_mindbody_location_id: 2 }],
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(fakeSupabase).toBeTypeOf('function')
})

describe('getAdminScope', () => {
  it('gives the desk of the branch online sales are recorded at the online sales screens', async () => {
    state.userId = 'desk-sf'

    expect(await getAdminScope()).toEqual({
      isLocationRestricted: true, locationName: 'San Francisco', isMobileManager: false, onlineSales: true,
    })
  })

  // To look only: the screens and their APIs keep that desk from every action.
  it('gives them to the desk of the other branch too', async () => {
    state.userId = 'desk-cde'

    expect(await getAdminScope()).toEqual({
      isLocationRestricted: true, locationName: 'Costa del Este', isMobileManager: false, onlineSales: true,
    })
  })

  it('does not give them to a desk while the shop names no branch for its sales', async () => {
    state.userId = 'desk-cde'
    state.tables.gc_shop_settings = []

    expect((await getAdminScope()).onlineSales).toBe(false)
  })

  it('follows the shop setting when the sales are recorded at the other branch', async () => {
    state.userId = 'desk-cde'
    state.tables.gc_shop_settings = [{ id: 1, default_mindbody_location_id: 1 }]

    expect((await getAdminScope()).onlineSales).toBe(true)
  })

  it('keeps a branch desk a branch desk, without those screens, when the access could not be checked', async () => {
    state.userId = 'desk-sf'
    state.notRead = 'gc_shop_settings'

    expect(await getAdminScope()).toEqual({
      isLocationRestricted: true, locationName: 'San Francisco', isMobileManager: false, onlineSales: false,
    })
  })

  it('leaves a full admin and a mobile manager as they were', async () => {
    state.userId = 'owner'
    expect(await getAdminScope()).toEqual({
      isLocationRestricted: false, locationName: null, isMobileManager: false, onlineSales: false,
    })

    state.userId = 'manager'
    expect(await getAdminScope()).toEqual({
      isLocationRestricted: false, locationName: null, isMobileManager: true, onlineSales: false,
    })
  })
})
