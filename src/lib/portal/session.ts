import type { User } from '@supabase/supabase-js'
import { createClient as createServerSupabase } from '@/lib/supabase/server'

// Who is signed in, for the portal's routes.
//
// The portal signs customers in with a code only: by email (Supabase sends
// it) or by WhatsApp (api/portal/auth/verify-otp). It never asks for a
// password. Supabase itself takes one, though: anyone can sign up there with
// another person's email and a password of their own, and that person's own
// first sign-in by code then confirms the account. From then on the password
// opens it. So a session that was opened with a password is not taken for
// that person: it is answered as no session, everywhere in the portal.

/**
 * Whether a session token says it was opened with a password: its `amr` claim
 * lists how the session was authenticated (`pwd` is the standard's short name
 * for a password). A token that does not say is not refused.
 */
function openedWithPassword(accessToken: string): boolean {
  try {
    const claims: unknown = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'))
    const methods = (claims as { amr?: unknown } | null)?.amr
    if (!Array.isArray(methods)) return false
    return methods.some((entry) => {
      const method = typeof entry === 'string' ? entry : (entry as { method?: unknown } | null)?.method
      return method === 'password' || method === 'pwd'
    })
  } catch {
    return false
  }
}

/**
 * The user this request is signed in as, or null.
 *
 * The token is the one in the request's cookies; Supabase is asked whether
 * that very token is good before anything it says is believed.
 */
export async function portalUser(): Promise<User | null> {
  const supabase = await createServerSupabase()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) return null

  const { data: { user } } = await supabase.auth.getUser(session.access_token)
  if (!user) return null

  if (openedWithPassword(session.access_token)) {
    console.warn('Portal: refused a session that was opened with a password')
    return null
  }
  return user
}
