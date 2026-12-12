import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(tables.current as FakeTables) }))

import { POST } from './route'
import { signUnsubscribe } from '@/lib/mailer/unsubscribeToken'

const post = (query: string, body?: string) =>
  POST(
    new NextRequest(`https://mimosa.example/api/mailer/unsubscribe${query}`, {
      method: 'POST',
      ...(body ? { body, headers: { 'content-type': 'application/x-www-form-urlencoded' } } : {}),
    })
  )

describe('POST /api/mailer/unsubscribe', () => {
  beforeEach(() => {
    vi.stubEnv('MAILER_SECRET', 'test-secret')
    tables.current = { email_consents: [] }
  })
  afterEach(() => vi.unstubAllEnvs())

  it('records a no for a valid token (one-click form body, no session)', async () => {
    const res = await post(`?t=${signUnsubscribe('ana@gmail.com')}`, 'List-Unsubscribe=One-Click')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(tables.current.email_consents).toHaveLength(1)
    expect(tables.current.email_consents[0]).toMatchObject({ email: 'ana@gmail.com', status: 'no', source: 'unsubscribe' })
  })

  it('answers 200 again when the address already said no', async () => {
    const t = signUnsubscribe('ana@gmail.com')
    expect((await post(`?t=${t}`)).status).toBe(200)
    expect((await post(`?t=${t}`)).status).toBe(200)
  })

  it('answers 400 and writes nothing for a bad or missing token', async () => {
    const t = signUnsubscribe('ana@gmail.com')
    expect((await post(`?t=${t}x`)).status).toBe(400)
    expect((await post('?t=garbage')).status).toBe(400)
    expect((await post('')).status).toBe(400)
    expect(tables.current.email_consents).toHaveLength(0)
  })
})
