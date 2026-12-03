import { randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient as createServerSupabase } from '@/lib/supabase/server'
import { phoneAccountAddress, proveClient, provedEmail, saveLink, serviceClient } from '@/lib/portal/clientLink'
import { toClientId } from '@/lib/portal/ownClient'
import { checkPhoneCode } from '@/lib/portal/phoneCode'
import { whatsAppNumber } from '@/lib/portal/phones'

const answer = (status: number, error: string) => NextResponse.json({ error }, { status })

/** Written by the server on a phone account once nobody but the server can open it (see `openPhoneAccount`). */
const SECURED = 'phone_account_secured'

type Opened =
  | { ok: true; user: { id: string }; tokenHash: string }
  | { ok: false; response: NextResponse }

/**
 * Finds or makes the phone's own Supabase account and makes a one-time token
 * the browser turns into its session. The account is found through the auth
 * server itself, never through a `profiles` row.
 *
 * Anyone can sign up at Supabase with a phone's address and a password of
 * their own before the phone's owner ever signs in; the owner's first sign-in
 * would then confirm an account that answers to a stranger's password. So an
 * account this route has not secured yet gets, once, a random password nobody
 * keeps and is confirmed here, and only then is the token made (a new
 * password may end the tokens made before it). Accounts made here are born
 * secured: confirmed, with no password.
 *
 * An account whose role is above `user` is never opened this way.
 */
async function openPhoneAccount(db: SupabaseClient, address: string): Promise<Opened> {
  const fail = (what: string, detail: string | undefined, error: string): Opened => {
    console.error(`Verify OTP: ${what}:`, detail)
    return { ok: false, response: answer(500, error) }
  }
  const makeToken = () => db.auth.admin.generateLink({ type: 'magiclink', email: address })

  const { error: createError } = await db.auth.admin.createUser({
    email: address,
    email_confirm: true,
    app_metadata: { [SECURED]: true },
  })
  if (createError && createError.code !== 'email_exists') {
    return fail('could not create the account', createError.message, 'Error al crear cuenta')
  }

  let { data: link, error: linkError } = await makeToken()
  if (linkError || !link?.user || !link.properties?.hashed_token) {
    return fail('could not make the session token', linkError?.message, 'Error al crear sesión')
  }
  const user = link.user

  const { data: profile, error: roleError } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle<{ role: string | null }>()
  if (roleError) return fail('could not read the account role', roleError.message, 'Error al acceder a la cuenta')
  if (profile?.role && profile.role !== 'user') {
    console.warn('Verify OTP: refused to open an account whose role is not user')
    return { ok: false, response: answer(403, 'Esta cuenta no puede iniciar sesión con un código de WhatsApp.') }
  }

  if (user.app_metadata?.[SECURED] !== true) {
    const { error: secureError } = await db.auth.admin.updateUserById(user.id, {
      // Random, kept by nobody. The ending makes it pass any character rule
      // the project sets for passwords; it adds nothing to guess.
      password: `${randomBytes(32).toString('base64url')}aA1!`,
      email_confirm: true,
      app_metadata: { [SECURED]: true },
    })
    if (secureError) return fail('could not secure the account', secureError.message, 'Error al acceder a la cuenta')

    ;({ data: link, error: linkError } = await makeToken())
    if (linkError || !link?.properties?.hashed_token) {
      return fail('could not make the session token', linkError?.message, 'Error al crear sesión')
    }
  }

  return { ok: true, user: { id: user.id }, tokenHash: link.properties.hashed_token }
}

/**
 * POST /api/portal/auth/verify-otp
 * Takes the code WhatsApp delivered to `phone` and, once it is right, links
 * the client the caller names if that phone is on the client's record in
 * Mindbody (lib/portal/clientLink.ts). A code gets five tries
 * (lib/portal/phoneCode.ts).
 *
 * Body: { phone, otp_code, clientId, keepSession? }; nothing else in it is read.
 * - Without `keepSession`: signs the caller in to the phone's own account.
 *   Returns { success, token_hash, session_email, clientId, clientName }.
 * - With `keepSession: true` (the second step of claiming a client with a new
 *   email and phone): the caller is already signed in and stays so; their
 *   account is linked when the phone, or the email they signed in with, is on
 *   the record. Returns { success, linked: true, clientId, clientName }.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    // Written as send-otp wrote it: the number the code was delivered to.
    const phone = whatsAppNumber(body?.phone)
    const code = typeof body?.otp_code === 'string' ? body.otp_code : ''
    const clientId = toClientId(body?.clientId)

    if (phone.length < 8 || !clientId) return answer(400, 'Parámetros incompletos')
    if (!/^\d{6}$/.test(code)) return answer(400, 'Código inválido. Debe tener 6 dígitos.')

    let signedIn: { id: string; email?: string; email_confirmed_at?: string } | null = null
    if (body?.keepSession === true) {
      const supabase = await createServerSupabase()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return answer(401, 'No autenticado')
      signedIn = user
    }

    const db = serviceClient()

    const checked = await checkPhoneCode(db, phone, code)
    if (!checked.ok) {
      if (checked.reason === 'locked') return answer(429, 'Demasiados intentos. Solicita un código nuevo.')
      if (checked.reason === 'busy') return answer(429, 'Estamos verificando tu código. Intenta de nuevo.')
      return answer(401, 'Código incorrecto o expirado')
    }

    // The one Mindbody read, and only for a caller who holds the phone.
    const proof = await proveClient(clientId, { phone, email: signedIn ? provedEmail(signedIn) : null })
    if (!proof.ok) return proof.response
    const client = { clientId: proof.clientId, clientName: proof.clientName }

    if (signedIn) {
      await saveLink(db, signedIn, client, { type: 'phone', value: phone })
      return NextResponse.json({ success: true, linked: true, ...client })
    }

    // The phone's own account, always (the owner's decision, 2026-12-03). The
    // account of an email is opened only by a code Supabase sent to that
    // email, so no email in a request, and none on the client's record, picks
    // the account here.
    const address = phoneAccountAddress(phone)

    const account = await openPhoneAccount(db, address)
    if (!account.ok) return account.response

    await saveLink(db, { id: account.user.id, email: address }, client, { type: 'phone', value: phone })

    return NextResponse.json({ success: true, token_hash: account.tokenHash, session_email: address, ...client })
  } catch (error) {
    console.error('Verify OTP error:', error instanceof Error ? error.message : error)
    return answer(500, 'Error interno al verificar código')
  }
}
