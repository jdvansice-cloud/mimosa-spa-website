import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'

// WATI's chatbot asks whose turn it is for a chat that named no spa. The real
// route, with the database function replaced. The chat's phone goes to the
// database function, and not to the log.

const asked = vi.hoisted(() => ({ phones: [] as string[] }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () =>
    fakeSupabase(
      {},
      {
        rpc: {
          wati_round_robin_next: (args) => {
            asked.phones.push((args as { p_phone: string }).p_phone)
            return [{ team: 'cde', reused: false }]
          },
        },
      }
    ),
}))

import { POST } from './route'

const ask = (body: unknown) =>
  POST(
    new NextRequest('https://mimosa.example/api/wati/round-robin', {
      method: 'POST',
      headers: { authorization: 'Bearer round-robin-secret' },
      body: JSON.stringify(body),
    })
  )

let written: () => string

beforeEach(() => {
  vi.stubEnv('WATI_ROUND_ROBIN_SECRET', 'round-robin-secret')
  asked.phones = []
  written = captureLog()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/wati/round-robin', () => {
  it('answers the team for the phone, and logs the team without the phone', async () => {
    const res = await ask({ phone: '+507 6612-4546' })

    expect(await res.json()).toEqual({ team: 'cde', reused: false })
    expect(asked.phones).toEqual(['50766124546'])
    expect(written()).toContain('WATI round-robin: chat with a phone -> cde')
    expect(written()).not.toContain('66124546')
  })

  it('says in the log that a chat came with no phone', async () => {
    const res = await ask({})

    expect(await res.json()).toEqual({ team: 'cde', reused: false })
    expect(asked.phones[0]).toMatch(/^unknown-\d+$/)
    expect(written()).toContain('WATI round-robin: chat with no phone -> cde')
  })
})
