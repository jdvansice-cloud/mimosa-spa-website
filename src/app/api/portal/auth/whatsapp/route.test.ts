import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'

// The portal's sign-in link by WhatsApp. The real route, with the database and
// the WhatsApp sender replaced. The request carries the client's phone, name
// and email: they go to the table and to the sender, and not to the log.

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
const wati = vi.hoisted(() => ({ isWatiConfigured: vi.fn(), sendPhoneVerification: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(tables.current as FakeTables) }))
vi.mock('@/lib/booking/wati', () => wati)

import { POST } from './route'

const REQUEST = {
  phone: '50766124546',
  clientName: 'Mariela Quintero',
  clientId: '100012345',
  email: 'mariela.quintero@example.com',
}

let written: () => string

beforeEach(() => {
  tables.current = { phone_verifications: [] }
  wati.isWatiConfigured.mockReset().mockReturnValue(true)
  wati.sendPhoneVerification.mockReset().mockResolvedValue({ result: true })
  written = captureLog()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/portal/auth/whatsapp', () => {
  it('stores and sends the link for the client, and logs their Mindbody id alone', async () => {
    const res = await POST(
      new NextRequest('https://mimosa.example/api/portal/auth/whatsapp', { method: 'POST', body: JSON.stringify(REQUEST) })
    )

    expect(await res.json()).toEqual({ success: true, message: 'Verification link sent via WhatsApp' })
    expect(tables.current.phone_verifications).toHaveLength(1)
    expect(tables.current.phone_verifications[0]).toMatchObject({
      phone: REQUEST.phone,
      client_id: REQUEST.clientId,
      client_name: REQUEST.clientName,
      email: REQUEST.email,
    })
    expect(wati.sendPhoneVerification).toHaveBeenCalledWith(
      expect.objectContaining({ clientName: REQUEST.clientName, clientPhone: REQUEST.phone })
    )
    expect(written()).toContain('WhatsApp verification request:')
    expect(written()).toContain("clientId: '100012345'")
    for (const piece of ['Mariela', 'Quintero', 'mariela.quintero', 'example.com', '66124546']) {
      expect(written()).not.toContain(piece)
    }
  })

  it('says in the log which of the parts a refused request left out', async () => {
    const res = await POST(
      new NextRequest('https://mimosa.example/api/portal/auth/whatsapp', {
        method: 'POST',
        body: JSON.stringify({ ...REQUEST, phone: '' }),
      })
    )

    expect(res.status).toBe(400)
    expect(written()).toContain('hasPhone: false')
    expect(written()).toContain('hasClientName: true')
    expect(written()).not.toContain('Mariela')
  })
})
