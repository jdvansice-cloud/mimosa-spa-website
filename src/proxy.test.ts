import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// A request for /es/null (see lib/strayAddress.ts): the proxy writes who asked
// and hands the request on exactly as it does for any other public address.
//
// The language router cannot be loaded by the test runner, so a stand-in takes
// its place: it marks its answer, and the tests check that the proxy still
// returns that answer.
vi.mock('next-intl/middleware', () => ({
  default: () => (request: NextRequest) =>
    NextResponse.next({ headers: { 'x-language-router': request.nextUrl.pathname } }),
}))

import { proxy } from './proxy'

let logs: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  // No sign-in server: the session check of a public page passes straight on.
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '')
  logs = vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const ask = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`https://mimosa.example${path}`, { headers }))

describe('the proxy and a request for an address that is no address', () => {
  it('writes who asked for /es/null and hands the request on as before', async () => {
    const response = await ask('/es/null', {
      'sec-fetch-dest': 'image',
      referer: 'https://mimosa.example/es/reservar',
      'user-agent': 'SomeCrawler/1.0',
    })

    expect(logs.mock.calls).toEqual([
      [expect.stringMatching(/^Stray address \/es\/null: asked as image .* from mimosa\.example\/es\/reservar; by SomeCrawler\/1\.0$/)],
    ])
    expect(response.headers.get('x-language-router')).toBe('/es/null')
  })

  it('writes it for /null too', async () => {
    const response = await ask('/null')

    expect(logs.mock.calls).toEqual([[expect.stringContaining('Stray address /null:')]])
    expect(response.headers.get('x-language-router')).toBe('/null')
  })

  it('writes nothing for a real page', async () => {
    const response = await ask('/es/reservar', { 'user-agent': 'SomeCrawler/1.0' })

    expect(logs).not.toHaveBeenCalled()
    expect(response.headers.get('x-language-router')).toBe('/es/reservar')
  })
})
