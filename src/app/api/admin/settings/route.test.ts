import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// The online discount as the settings route saves it and hands it out. The
// admin page keeps the field between 0 and 100 in the browser; here the server
// does, for a request that did not come from that page.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
}))

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  return { createClient: () => fakeSupabase(state.tables) }
})
// Outside Next there is no data cache to refresh.
vi.mock('next/cache', () => ({ revalidateTag: () => {}, unstable_cache: <T>(read: T) => read }))
// The caller is an admin: who may save is not what these tests are about.
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => null }))

import { GET, PUT } from './route'

const saved = () => state.tables.site_settings[0]

const save = (changes: Record<string, unknown>) =>
  PUT(
    new NextRequest('https://mimosa.example/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        phone_costa_del_este: '+507 6000-0001',
        phone_san_francisco: '+507 6000-0002',
        email: 'info@example.com',
        whatsapp_number: '50760000000',
        whatsapp_message: 'Hola',
        weekday_open: '09:00',
        weekday_close: '20:00',
        weekend_open: '09:00',
        weekend_close: '18:00',
        instagram_url: '',
        facebook_url: '',
        whatsapp_dual_channel: true,
        online_discount_active: true,
        online_discount_percent: 10,
        ...changes,
      }),
    })
  )

beforeEach(() => {
  state.tables = {
    site_settings: [{ id: 's1', whatsapp_number: '50760000000', online_discount_active: true, online_discount_percent: 10 }],
  }
  // The route prints every request it is sent.
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('PUT /api/admin/settings', () => {
  it('saves an online discount between 0 and 100', async () => {
    const res = await save({ online_discount_percent: 20, whatsapp_number: '50761111111' })

    expect(res.status).toBe(200)
    expect(saved()).toMatchObject({ online_discount_percent: 20, whatsapp_number: '50761111111' })
  })

  it.each([150, -5, 'gratis'])(
    'refuses an online discount of %s, says why, and saves nothing of that request',
    async (percent) => {
      const res = await save({ online_discount_percent: percent, whatsapp_number: '50761111111' })

      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/entre 0 y 100/)
      expect(saved()).toMatchObject({ online_discount_percent: 10, whatsapp_number: '50760000000' })
    }
  )

  it('saves 0 when the request names no discount', async () => {
    const res = await save({ online_discount_percent: undefined })

    expect(res.status).toBe(200)
    expect(saved().online_discount_percent).toBe(0)
  })
})

describe('GET /api/admin/settings', () => {
  it('hands out the stored online discount', async () => {
    const { data } = await (await GET()).json()

    expect(data).toMatchObject({ online_discount_active: true, online_discount_percent: 10, whatsapp_number: '50760000000' })
  })

  // The booking widget prices the treatments it shows from this answer.
  it.each([150, -5])('hands out 0 when the stored percent is %s, which checkout would not take off', async (stored) => {
    saved().online_discount_percent = stored

    const { data } = await (await GET()).json()

    expect(data.online_discount_percent).toBe(0)
  })
})
