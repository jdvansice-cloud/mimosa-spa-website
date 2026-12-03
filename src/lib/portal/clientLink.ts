import { NextResponse } from 'next/server'
import { createClient as createServiceClient, type SupabaseClient } from '@supabase/supabase-js'
import { getClientWithCustomFields } from '@/lib/booking/mindbody'
import { createClient as createServerSupabase } from '@/lib/supabase/server'
import { toClientId } from './ownClient'

// Which Mindbody client a portal account may be linked to.
//
// `profiles.mindbody_client_id` is what every portal route trusts (see
// ownClient.ts), so it is written in one place, here, and only on proof: the
// server reads the client from Mindbody and links it when something the
// caller has PROVED is on that record. Either the phone a WhatsApp code was
// just sent to (the client's mobile or home phone), or the email of the
// session (the client's email). Nothing the browser says links anything:
// not a client id in a request, not a name, not an email.
//
// One Mindbody read per link. Mindbody is metered.

/** The domain of the made-up addresses that phone accounts carry (`phone.<digits>@…`). */
const PHONE_ACCOUNT_DOMAIN = '@auth.mimosaspa.app'

/**
 * The address of a phone's own account: the one account a WhatsApp code sent
 * to that phone signs in. It is no mailbox; Supabase only needs every account
 * to have an address.
 */
export function phoneAccountAddress(phoneDigits: string): string {
  return `phone.${phoneDigits}${PHONE_ACCOUNT_DOMAIN}`
}

const NOT_THEIRS = 'No pudimos confirmar que esta cuenta te pertenece. Prueba con el otro método de verificación o escríbenos por WhatsApp.'

export function serviceClient(): SupabaseClient {
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}

/**
 * Whether two written phone numbers are the same phone: the same digits, or
 * one of them is the other with nothing but a country code (one to three
 * digits) in front. Mindbody often holds a number as the front desk typed it,
 * without the country code.
 *
 * Two full numbers that only end alike (the same local number in two
 * countries) are two phones. `phoneNumbersMatch` in lib/booking/constants.ts,
 * which compares the last eight digits, would take them for one.
 */
export function samePhone(a: unknown, b: unknown): boolean {
  const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '')
  const [short, long] = [digits(a), digits(b)].sort((x, y) => x.length - y.length)
  if (short.length < 7) return false
  return long.endsWith(short) && long.length - short.length <= 3
}

const email = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')

/**
 * The email a session proves, or null when it proves none: the address must be
 * confirmed by Supabase, and must not be the made-up address of a phone
 * account, which is no mailbox of the user's.
 */
export function provedEmail(user: { email?: string | null; email_confirmed_at?: string | null }): string | null {
  const address = email(user.email)
  if (!address || !user.email_confirmed_at || address.endsWith(PHONE_ACCOUNT_DOMAIN)) return null
  return address
}

export type ClientProof =
  | { ok: true; clientId: number; clientName: string }
  | { ok: false; response: NextResponse }

const refuse = (status: 400 | 403 | 502, error: string): ClientProof => ({
  ok: false,
  response: NextResponse.json({ error }, { status }),
})

/**
 * Reads the client from Mindbody (the one metered call) and says whether what
 * the caller proved is on its record. A client Mindbody does not have is
 * refused in the same words as one that is somebody else's.
 *
 * On `ok`, use the id and the name it returns, not what the caller sent.
 */
export async function proveClient(
  requestedClientId: unknown,
  proved: { phone?: string | null; email?: string | null }
): Promise<ClientProof> {
  const clientId = toClientId(requestedClientId)
  if (!clientId) return refuse(400, 'clientId es requerido')
  if (!proved.phone && !proved.email) return refuse(403, NOT_THEIRS)

  let client: Awaited<ReturnType<typeof getClientWithCustomFields>>
  try {
    client = await getClientWithCustomFields(String(clientId))
  } catch (err) {
    console.error('Portal link: Mindbody did not answer:', err instanceof Error ? err.message : err)
    return refuse(502, 'No pudimos verificar tu cuenta en este momento. Intenta de nuevo.')
  }
  // The record must be the one asked for, not whatever came first in a list.
  if (!client || toClientId(client.Id) !== clientId) return refuse(403, NOT_THEIRS)

  const byPhone =
    !!proved.phone && (samePhone(proved.phone, client.MobilePhone) || samePhone(proved.phone, client.HomePhone))
  const byEmail = !!proved.email && email(proved.email) === email(client.Email)
  if (!byPhone && !byEmail) return refuse(403, NOT_THEIRS)

  return { ok: true, clientId, clientName: `${client.FirstName ?? ''} ${client.LastName ?? ''}`.trim() }
}

/**
 * Writes a proved link: the account's `profiles` row (the link every portal
 * route goes by; `role` is left alone), the `linked_accounts` row that lets
 * /api/portal/auth/lookup find the client by this credential, and the user
 * metadata, which pages use only as a guess.
 */
export async function saveLink(
  db: SupabaseClient,
  user: { id: string; email?: string | null },
  client: { clientId: number; clientName: string },
  credential: { type: 'email' | 'phone'; value: string }
): Promise<void> {
  const now = new Date().toISOString()

  const { error: profileError } = await db
    .from('profiles')
    .upsert(
      { id: user.id, email: user.email, mindbody_client_id: client.clientId, full_name: client.clientName, updated_at: now },
      { onConflict: 'id' }
    )
  if (profileError) throw new Error(profileError.message)

  const { error: linkError } = await db
    .from('linked_accounts')
    .upsert(
      {
        credential: credential.value,
        credential_type: credential.type,
        mindbody_client_id: client.clientId,
        client_name: client.clientName,
        verified_at: now,
      },
      { onConflict: 'credential,credential_type,mindbody_client_id' }
    )
  if (linkError) console.error('Portal link: could not save the linked account:', linkError.message)

  const { error: metadataError } = await db.auth.admin.updateUserById(user.id, {
    user_metadata: { full_name: client.clientName, mindbody_client_id: client.clientId },
  })
  if (metadataError) console.error('Portal link: could not update the user metadata:', metadataError.message)
}

/**
 * POST /api/portal/auth/link-account and /save-profile: links the signed-in
 * user to the client they name, if the email they signed in with is that
 * client's email in Mindbody. Body: `{ clientId }`; anything else in it is
 * not read.
 */
export async function linkSignedInUser(request: Request): Promise<NextResponse> {
  const supabase = await createServerSupabase()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const body: unknown = await request.json().catch(() => null)
  const requested = toClientId((body as { clientId?: unknown } | null)?.clientId)
  if (!requested) return NextResponse.json({ error: 'clientId es requerido' }, { status: 400 })

  const address = provedEmail(user)
  const proof = await proveClient(requested, { email: address })
  if (!proof.ok) return proof.response

  try {
    await saveLink(serviceClient(), user, proof, { type: 'email', value: address! })
  } catch (err) {
    console.error('Portal link: could not save the link:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Error al vincular cuenta' }, { status: 500 })
  }
  return NextResponse.json({ success: true, clientId: proof.clientId, clientName: proof.clientName })
}
