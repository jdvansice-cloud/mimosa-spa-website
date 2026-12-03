import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient as createServerSupabase } from '@/lib/supabase/server'
import { proveClient, provedEmail, saveLink, serviceClient } from '@/lib/portal/clientLink'
import { toClientId } from '@/lib/portal/ownClient'
import { checkPhoneCode } from '@/lib/portal/phoneCode'

const answer = (status: number, error: string) => NextResponse.json({ error }, { status })

/**
 * Finds or makes the Supabase account with this address and makes a one-time
 * token the browser turns into its session. The account is found through the
 * auth server itself, never through a `profiles` row, which its owner can edit.
 * An account whose role is above `user` is never opened this way.
 */
async function openAccount(
  db: SupabaseClient,
  address: string
): Promise<{ ok: true; user: { id: string; email?: string }; tokenHash: string } | { ok: false; response: NextResponse }> {
  const { error: createError } = await db.auth.admin.createUser({ email: address, email_confirm: true })
  if (createError && createError.code !== 'email_exists') {
    console.error('Verify OTP: could not create the account:', createError.message)
    return { ok: false, response: answer(500, 'Error al crear cuenta') }
  }

  const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: 'magiclink', email: address })
  if (linkError || !link?.user || !link.properties?.hashed_token) {
    console.error('Verify OTP: could not make the session token:', linkError?.message)
    return { ok: false, response: answer(500, 'Error al crear sesión') }
  }

  const { data: profile, error: roleError } = await db
    .from('profiles')
    .select('role')
    .eq('id', link.user.id)
    .maybeSingle<{ role: string | null }>()
  if (roleError) {
    console.error('Verify OTP: could not read the account role:', roleError.message)
    return { ok: false, response: answer(500, 'Error al acceder a la cuenta') }
  }
  if (profile?.role && profile.role !== 'user') {
    console.warn('Verify OTP: refused to open an account whose role is not user')
    return { ok: false, response: answer(403, 'Esta cuenta no puede iniciar sesión con un código de WhatsApp.') }
  }

  return { ok: true, user: link.user, tokenHash: link.properties.hashed_token }
}

/**
 * POST /api/portal/auth/verify-otp
 * Takes the code WhatsApp delivered to `phone` and, once it is right, links
 * the client the caller names if that phone is on the client's record in
 * Mindbody (lib/portal/clientLink.ts). A code gets five tries
 * (lib/portal/phoneCode.ts).
 *
 * Body: { phone, otp_code, clientId, keepSession? }
 * - Without `keepSession`: signs the caller in.
 *   Returns { success, token_hash, session_email, clientId, clientName }.
 * - With `keepSession: true` (the second step of claiming a client with a new
 *   email and phone): the caller is already signed in and stays so; their
 *   account is linked when the phone, or the email they signed in with, is on
 *   the record. Returns { success, linked: true, clientId, clientName }.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const phone = typeof body?.phone === 'string' || typeof body?.phone === 'number' ? String(body.phone).replace(/\D/g, '') : ''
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

    // TODO(owner's decision, asked 2026-12-03): which account a WhatsApp code
    // signs in. Until then it is still the email the request names, which is
    // the open half of the takeover (see the two `it.todo` in route.test.ts).
    const requestEmail = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : ''
    const address = requestEmail || `phone.${phone}@auth.mimosaspa.app`

    const account = await openAccount(db, address)
    if (!account.ok) return account.response

    await saveLink(db, { id: account.user.id, email: address }, client, { type: 'phone', value: phone })

    return NextResponse.json({ success: true, token_hash: account.tokenHash, session_email: address, ...client })
  } catch (error) {
    console.error('Verify OTP error:', error instanceof Error ? error.message : error)
    return answer(500, 'Error interno al verificar código')
  }
}
