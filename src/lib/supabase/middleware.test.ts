import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { updateSession } from './middleware'

// The session check every page view goes through. The real check and the real
// sign-in library, with only the network replaced.
//
// A browser can bring a sign-in the server no longer accepts (everyone was
// signed out on 6 Dec 2026; an account can be removed). The check signs that
// browser out: its cookie is cleared on the same answer, so each browser does
// it once. The library announces it with console.error, twice, and has no
// setting for that: about 14 page views a day stood in the live log as
// errors, for something that had gone as it should.

const COOKIE = 'sb-testref-auth-token'
const USER = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'visitor@example.com' }
const session = (expiresInSeconds: number, tokens = 'old') => ({
  access_token: `${tokens}-access-token`,
  refresh_token: `${tokens}-refresh-token`,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
  user: USER,
})
const cookieOf = (s: object) => `${COOKIE}=base64-${Buffer.from(JSON.stringify(s)).toString('base64url')}`
const pageView = (cookie?: string) =>
  new NextRequest('https://mimosa.example/es/reservar', cookie ? { headers: { cookie } } : undefined)

const json = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const NOT_ACCEPTED = () =>
  json(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' })

/** What the sign-in server answers to a request to renew a sign-in. */
let renewal: () => Response
let asked: string[]
let errors: ReturnType<typeof vi.spyOn>
let infos: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://testref.supabase.co')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
  asked = []
  renewal = NOT_ACCEPTED
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  infos = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input)
    asked.push(url.replace('https://testref.supabase.co', ''))
    return url.includes('/auth/v1/token') ? renewal() : json(200, USER)
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the session check of a page view', () => {
  it('signs out a browser whose sign-in is no longer accepted, and writes no error', async () => {
    const request = pageView(cookieOf(session(-86_400)))

    const response = await updateSession(request)

    expect(asked).toEqual(['/auth/v1/token?grant_type=refresh_token'])
    // The cookie is cleared for the browser and for the page that renders next.
    expect(response.cookies.get(COOKIE)).toMatchObject({ value: '', maxAge: 0 })
    expect(request.cookies.get(COOKIE)?.value).toBe('')
    expect(errors).not.toHaveBeenCalled()
    expect(infos.mock.calls).toEqual([['Session check: a browser brought a sign-in that is no longer accepted; it was signed out']])
  })

  it('still writes any other error of the library', async () => {
    renewal = () => json(400, { code: 400, error_code: 'validation_failed', msg: 'Something else went wrong' })

    await updateSession(pageView(cookieOf(session(-86_400))))

    expect(errors).toHaveBeenCalled()
    expect(String(errors.mock.calls[0][0])).toContain('Something else went wrong')
    expect(infos).not.toHaveBeenCalled()
  })

  it('leaves alone the same error written by anything else while a check is running', async () => {
    const elsewhere = Object.assign(new Error('Invalid Refresh Token: Refresh Token Not Found'), {
      __isAuthError: true,
      status: 400,
      code: 'refresh_token_not_found',
    })
    const check = updateSession(pageView(cookieOf(session(-86_400))))
    console.error(elsewhere)
    await check
    console.error(elsewhere)

    expect(errors.mock.calls).toEqual([[elsewhere], [elsewhere]])
  })

  it('renews a sign-in that has run out and is still accepted', async () => {
    renewal = () => json(200, session(3600, 'new'))

    const response = await updateSession(pageView(cookieOf(session(-60))))

    expect(asked[0]).toBe('/auth/v1/token?grant_type=refresh_token')
    const renewed = response.cookies.get(COOKIE)?.value ?? ''
    expect(JSON.parse(Buffer.from(renewed.replace(/^base64-/, ''), 'base64url').toString())).toMatchObject({
      access_token: 'new-access-token',
      refresh_token: 'new-refresh-token',
    })
    expect(errors).not.toHaveBeenCalled()
    expect(infos).not.toHaveBeenCalled()
  })

  it('leaves a current sign-in as it is', async () => {
    const response = await updateSession(pageView(cookieOf(session(3000))))

    expect(asked).toEqual(['/auth/v1/user'])
    expect(response.cookies.getAll()).toEqual([])
    expect(errors).not.toHaveBeenCalled()
    expect(infos).not.toHaveBeenCalled()
  })

  it('asks nothing for a visitor who is not signed in', async () => {
    const response = await updateSession(pageView())

    expect(asked).toEqual([])
    expect(response.cookies.getAll()).toEqual([])
    expect(errors).not.toHaveBeenCalled()
    expect(infos).not.toHaveBeenCalled()
  })
})
