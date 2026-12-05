import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { FakeTables } from '@/lib/testing/fakeSupabase'

// The "Recoger en el spa activo" switch: full admins only, and a database that
// has not had the migration yet answers a clear error without saving anything.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => null }))
vi.mock('next/cache', () => ({ revalidateTag: () => {}, unstable_cache: <T,>(f: T) => f }))
vi.mock('@/lib/booking/mindbody', () => ({ getGiftCardProducts: async () => [] }))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return { createClient: () => fake(state.tables as FakeTables) }
})

import { GET, PUT } from './route'

const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: null, locationConfigId }
}
const put = (settings: Record<string, unknown>) =>
  PUT(new NextRequest('https://mimosa.example/api/admin/giftcards/shop', { method: 'PUT', body: JSON.stringify({ settings }) }))
const base = { shop_enabled: true, notify_email: 'a@example.com', default_mindbody_location_id: 1 }
const row = () => state.tables.gc_shop_settings[0]

beforeEach(() => {
  state.ctx = null
  state.tables = { gc_shop_settings: [{ id: 1, shop_enabled: false, notify_email: null }], gc_catalog_items: [] }
})
afterEach(() => vi.restoreAllMocks())

describe('shop settings PUT: pick-up switch', () => {
  it('saves the switch for a full admin when the column exists', async () => {
    row().pickup_enabled = false
    as(null)
    const res = await put({ ...base, pickup_enabled: true })
    expect(res.status).toBe(200)
    expect(row().pickup_enabled).toBe(true)
    expect(row().shop_enabled).toBe(true)
  })

  it('lets a branch desk save the other settings when pick-up is unchanged', async () => {
    row().pickup_enabled = true
    as('cfg-cde')
    const res = await put({ ...base, pickup_enabled: true })
    expect(res.status).toBe(200)
    expect(row().shop_enabled).toBe(true)
    expect(row().pickup_enabled).toBe(true)
  })

  it('answers a plain 500, not the migration message, when the settings cannot be read', async () => {
    state.tables.gc_shop_settings = []
    as(null)
    const res = await put({ ...base, pickup_enabled: true })
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toMatch(/migraci/i)
  })

  it('refuses a branch desk that changes the switch, and saves nothing', async () => {
    row().pickup_enabled = false
    as('cfg-cde')
    const res = await put({ ...base, pickup_enabled: true })
    expect(res.status).toBe(403)
    expect(row().pickup_enabled).toBe(false)
    expect(row().shop_enabled).toBe(false)
  })

  it('answers a clear error and saves none of the settings when the column is not there yet', async () => {
    as(null)
    const res = await put({ ...base, pickup_enabled: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/migraci/i)
    expect(row().shop_enabled).toBe(false)
    expect('pickup_enabled' in row()).toBe(false)
  })

  it('leaves pick-up alone when the page did not send the key', async () => {
    row().pickup_enabled = true
    as(null)
    const res = await put(base)
    expect(res.status).toBe(200)
    expect(row().pickup_enabled).toBe(true)
  })
})

describe('shop settings GET', () => {
  it('answers while the pick-up column does not exist', async () => {
    as(null)
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).settings.shop_enabled).toBe(false)
  })
})
