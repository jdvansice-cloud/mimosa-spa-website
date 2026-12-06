import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { pickupBranches, pickupSpas } from './pickupBranches'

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

  // With no series of its own the shop cannot be told from a real spa: pick-up stays off.
  it('lists none when no shop series is set', async () => {
    const t = tables({ pickup_enabled: true, serial_config_id: null })
    expect(await pickupBranches(fakeSupabase(t))).toEqual([])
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

// The spas named by pick-up cards: their name for the buyer's texts and the
// address that tells each spa a card is waiting. The address column comes
// from a migration run by hand, and nothing here may fail a purchase.
describe('pickupSpas', () => {
  const spas = (): FakeTables => ({
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true, pickup_notify_email: 'cde@mimosa.example' },
      { id: 'cfg-sf', location_name: 'San Francisco', is_active: false, pickup_notify_email: null },
      { id: 'cfg-x', location_name: 'Otra', is_active: true },
    ],
  })

  it('names each spa asked for, with its notice address when it has one', async () => {
    const got = await pickupSpas(fakeSupabase(spas()), ['cfg-cde', 'cfg-sf', 'cfg-cde', null])
    expect([...got.entries()]).toEqual([
      ['cfg-cde', { name: 'Costa del Este', notifyEmail: 'cde@mimosa.example' }],
      ['cfg-sf', { name: 'San Francisco', notifyEmail: null }],
    ])
  })

  it('gives no address when the column is not there yet', async () => {
    const got = await pickupSpas(fakeSupabase(spas()), ['cfg-x'])
    expect(got.get('cfg-x')).toEqual({ name: 'Otra', notifyEmail: null })
  })

  it('reads nothing when no spa is asked for', async () => {
    const reads: string[] = []
    const db = fakeSupabase(spas(), { readFails: (t) => { reads.push(t); return false } })
    expect((await pickupSpas(db, [null, undefined, ''])).size).toBe(0)
    expect(reads).toEqual([])
  })

  it('answers with none, and does not throw, when the read fails', async () => {
    const db = fakeSupabase(spas(), { readFails: () => true })
    expect((await pickupSpas(db, ['cfg-cde'])).size).toBe(0)
  })
})
