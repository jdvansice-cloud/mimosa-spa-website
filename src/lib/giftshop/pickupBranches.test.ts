import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { pickupBranches } from './pickupBranches'

// Which spas offer a physical card to pick up: the active branches, never the
// shop's own series, and none unless the owner switched pick-up on.

const tables = (settings: Record<string, unknown>): FakeTables => ({
  gc_shop_settings: [{ id: 1, serial_config_id: 'cfg-online', ...settings }],
  gift_card_serial_config: [
    { id: 'cfg-cde', location_name: 'Mimosa Spa | Costa del Este', is_active: true },
    { id: 'cfg-sf', location_name: 'Mimosa Spa | San Francisco', is_active: true },
    { id: 'cfg-old', location_name: 'Mimosa Spa | Cerrada', is_active: false },
    { id: 'cfg-online', location_name: 'Mimosa Spa | Tienda', is_active: true },
  ],
})

describe('pickupBranches', () => {
  it('lists the active branches except the shop series when pick-up is on', async () => {
    const db = fakeSupabase(tables({ pickup_enabled: true }))
    expect(await pickupBranches(db)).toEqual([
      { id: 'cfg-cde', name: 'Mimosa Spa | Costa del Este' },
      { id: 'cfg-sf', name: 'Mimosa Spa | San Francisco' },
    ])
  })

  it('still lists them when no shop series is set', async () => {
    const t = tables({ pickup_enabled: true, serial_config_id: null })
    expect((await pickupBranches(fakeSupabase(t))).map((b) => b.id)).toEqual(['cfg-cde', 'cfg-sf', 'cfg-online'])
  })

  it('lists none when pick-up is off', async () => {
    expect(await pickupBranches(fakeSupabase(tables({ pickup_enabled: false })))).toEqual([])
  })

  it('lists none when the settings row has no pickup_enabled column yet', async () => {
    expect(await pickupBranches(fakeSupabase(tables({})))).toEqual([])
  })

  it('lists none when the settings cannot be read', async () => {
    const db = fakeSupabase(tables({ pickup_enabled: true }), { readFails: (t) => t === 'gc_shop_settings' })
    expect(await pickupBranches(db)).toEqual([])
  })

  it('lists none when the branches cannot be read', async () => {
    const db = fakeSupabase(tables({ pickup_enabled: true }), { readFails: (t) => t === 'gift_card_serial_config' })
    expect(await pickupBranches(db)).toEqual([])
  })
})
