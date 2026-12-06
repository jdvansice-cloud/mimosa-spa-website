import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { account, profileOf, resetWorld, world } from '@/lib/testing/portalWorld'

// The real callbacks against a stand-in Supabase (see lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)

import { GET } from './route'
import { GET as GET_WITHOUT_LOCALE } from '../../../../portal/auth/callback/route'

const SITE = 'https://mimosa.example'

// The two callbacks are twins: /es/portal/auth/callback and /portal/auth/callback.
const callbacks = [
  {
    name: '/[locale]/portal/auth/callback',
    open: (query: string) =>
      GET(new Request(`${SITE}/es/portal/auth/callback${query}`), { params: Promise.resolve({ locale: 'es' }) }),
    portal: `${SITE}/es/portal`,
    login: `${SITE}/es/portal/login`,
  },
  {
    name: '/portal/auth/callback',
    open: (query: string) => GET_WITHOUT_LOCALE(new Request(`${SITE}/portal/auth/callback${query}`)),
    portal: `${SITE}/portal`,
    login: `${SITE}/portal/login`,
  },
]

beforeEach(() => {
  resetWorld()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe.each(callbacks)('GET $name', ({ open, portal, login }) => {
  it('signs the user in with a good code and sends them to the portal', async () => {
    const ana = account('ana@example.com')
    world.signInCodes['good-code'] = ana

    const res = await open('?code=good-code')

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(portal)
    expect(world.user).toBe(ana)
  })

  // The takeover: the link was written from a number in the URL.
  it('does not link the client named in the URL', async () => {
    const mallory = account('mallory@example.com')
    world.signInCodes['good-code'] = mallory

    const res = await open('?code=good-code&clientId=501')

    expect(profileOf(mallory)).toMatchObject({ mindbody_client_id: null })
    expect(res.headers.get('location')).toBe(portal)
  })

  it('sends a bad code back to the login page with an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await open('?code=stale-code')

    expect(res.headers.get('location')).toMatch(new RegExp(`^${login}\\?error=`))
    expect(world.user).toBeNull()
  })

  it('goes on to a page of this site named in `next`', async () => {
    world.signInCodes['good-code'] = account('ana@example.com')

    const res = await open(`?code=good-code&next=${encodeURIComponent('/es/reservar?step=3')}`)

    expect(res.headers.get('location')).toBe(`${SITE}/es/reservar?step=3`)
  })

  it.each(['.evil.example', '@evil.example/', '//evil.example/x', 'https://evil.example/x', '/\\evil.example'])(
    'does not send the user to another site: next=%s',
    async (next) => {
      world.signInCodes['good-code'] = account('ana@example.com')

      const res = await open(`?code=good-code&next=${encodeURIComponent(next)}`)

      expect(new URL(res.headers.get('location')!).host).toBe('mimosa.example')
    }
  )

  // A sign-in code in the server logs is a session for whoever reads them first.
  it('writes neither the code nor the address to the logs', async () => {
    const written: unknown[] = []
    for (const level of ['log', 'warn', 'error', 'info'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void written.push(...args))
    }
    world.signInCodes['good-code'] = account('ana@example.com')

    await open('?code=good-code&clientId=501')
    await open('?code=stale-code')

    const text = JSON.stringify(written)
    expect(text).not.toContain('good-code')
    expect(text).not.toContain('stale-code')
    expect(text).not.toContain('ana@example.com')
  })
})
