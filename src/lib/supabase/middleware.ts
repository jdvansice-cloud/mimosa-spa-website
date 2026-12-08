import { AsyncLocalStorage } from 'node:async_hooks'
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

interface CookieToSet {
  name: string
  value: string
  options?: CookieOptions
}

// A browser can bring a sign-in the server no longer accepts (everyone was
// signed out on 6 Dec 2026; an account can be removed). The check below then
// signs that browser out: its cookie is cleared on the same answer, so each
// browser does it once. Nothing went wrong, but the sign-in library announces
// it with console.error (twice: once for each listener it starts with a
// client), and has no setting for that. In the live log it stood as about 14
// errors a day.
//
// Those lines, and only those, are kept out of the error log: the library's
// own "refresh token not found", and only when it is written from inside a
// session check (the check carries a mark that its own work can see, and
// nothing else can). The check says it once, as information. Every other
// error, of the library or of anything else, is written as before.
const sessionCheck = new AsyncLocalStorage<{ signedOut: boolean }>()

const isSignInNoLongerAccepted = (written: unknown[]): boolean => {
  const e = written.length === 1 ? (written[0] as { __isAuthError?: unknown; code?: unknown } | null) : null
  return !!e && typeof e === 'object' && e.__isAuthError === true && e.code === 'refresh_token_not_found'
}

// The wrappers put around console.error here: one is never wrapped again.
const quietErrors = new WeakSet<object>()
function keepExpectedSignOutsOutOfTheErrorLog() {
  if (quietErrors.has(console.error)) return
  const write = console.error
  const quiet = (...written: unknown[]) => {
    const check = sessionCheck.getStore()
    if (check && isSignInNoLongerAccepted(written)) {
      check.signedOut = true
      return
    }
    write(...written)
  }
  quietErrors.add(quiet)
  console.error = quiet
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseAnonKey) {
    // Supabase not configured, just pass through
    return supabaseResponse
  }

  keepExpectedSignOutsOutOfTheErrorLog()
  const check = { signedOut: false }
  await sessionCheck.run(check, async () => {
    const supabase = createServerClient(
      supabaseUrl,
      supabaseAnonKey,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll()
          },
          setAll(cookiesToSet: CookieToSet[]) {
            cookiesToSet.forEach(({ name, value }: CookieToSet) => request.cookies.set(name, value))
            supabaseResponse = NextResponse.next({
              request,
            })
            cookiesToSet.forEach(({ name, value, options }: CookieToSet) =>
              supabaseResponse.cookies.set(name, value, options)
            )
          },
        },
      }
    )

    // IMPORTANT: Do NOT run any code between createServerClient and
    // supabase.auth.getUser(). A simple mistake could lead to users
    // being logged out unexpectedly.

    // This refreshes the session if expired - required for Server Components
    await supabase.auth.getUser()
  })
  if (check.signedOut) {
    console.log('Session check: a browser brought a sign-in that is no longer accepted; it was signed out')
  }

  return supabaseResponse
}
