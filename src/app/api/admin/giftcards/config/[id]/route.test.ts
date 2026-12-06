import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { FakeTables } from '@/lib/testing/fakeSupabase'

// The address that is told when a card is waiting at a spa: full admins only,
// an email or empty, and a clear error while the migration is not applied.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return { createClient: () => fake(state.tables as FakeTables) }
})

import { PATCH } from './route'
import { GET } from '../route'

const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: null, locationConfigId }
}
const patch = (id: string, body: Record<string, unknown>) =>
  PATCH(
    new NextRequest(`https://mimosa.example/api/admin/giftcards/config/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  )
const row = () => state.tables.gift_card_serial_config.find((r) => r.id === 'cfg-cde')!

beforeEach(() => {
  state.ctx = null
  state.tables = {
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Costa del Este', prefix: 'PCE', pickup_notify_email: null },
      { id: 'cfg-sf', location_name: 'San Francisco', prefix: 'PSF', pickup_notify_email: null },
    ],
  }
})
afterEach(() => vi.restoreAllMocks())

describe('config PATCH: pickup_notify_email', () => {
  it('saves a valid address for a full admin, trimmed', async () => {
    as(null)
    const res = await patch('cfg-cde', { pickup_notify_email: '  Recepcion@Example.com ' })
    expect(res.status).toBe(200)
    expect(row().pickup_notify_email).toBe('recepcion@example.com')
  })

  it('saves null when emptied', async () => {
    row().pickup_notify_email = 'a@example.com'
    as(null)
    expect((await patch('cfg-cde', { pickup_notify_email: '' })).status).toBe(200)
    expect(row().pickup_notify_email).toBeNull()
  })

  it('refuses something that is not an email', async () => {
    as(null)
    expect((await patch('cfg-cde', { pickup_notify_email: 'no-es-correo' })).status).toBe(400)
    expect(row().pickup_notify_email).toBeNull()
  })

  it('refuses a branch desk, even on its own row', async () => {
    as('cfg-cde')
    expect((await patch('cfg-cde', { pickup_notify_email: 'a@example.com' })).status).toBe(403)
    expect(row().pickup_notify_email).toBeNull()
  })

  it('answers a clear error and changes nothing while the column is not there yet', async () => {
    delete row().pickup_notify_email
    as(null)
    const res = await patch('cfg-cde', { pickup_notify_email: 'a@example.com', location_name: 'Otro' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/migraci/i)
    expect(row().location_name).toBe('Costa del Este')
  })
})

describe('config GET', () => {
  it('lists the configs while the column does not exist', async () => {
    as(null)
    for (const r of state.tables.gift_card_serial_config) delete r.pickup_notify_email
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).data).toHaveLength(2)
  })
})
