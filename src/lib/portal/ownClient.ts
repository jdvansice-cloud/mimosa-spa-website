import { NextResponse } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { portalUser } from './session'

export type OwnClientAccess =
  | { ok: true; userId: string; clientId: number }
  | { ok: false; response: NextResponse }

/** A Mindbody client id as the portal keeps it: a positive whole number, written in digits only. */
export function toClientId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const written = String(value)
  if (!/^\d+$/.test(written)) return null
  const id = Number(written)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * The Mindbody client a signed-in user is linked to: the one in their
 * `profiles` row, read the way /api/portal/client-id reads it (that route is
 * where every page gets the id it then asks for).
 *
 * Never the `mindbody_client_id` in the user metadata: a signed-in user can
 * write their own metadata from the browser (`supabase.auth.updateUser`), so
 * it would let anyone with an account name any client as theirs.
 */
async function linkedClientId(userId: string): Promise<number | null> {
  const serviceClient = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  const { data: profile, error } = await serviceClient
    .from('profiles')
    .select('mindbody_client_id')
    .eq('id', userId)
    .maybeSingle<{ mindbody_client_id: number | null }>()
  if (error) throw new Error(error.message)

  return toClientId(profile?.mindbody_client_id)
}

/**
 * The Mindbody client the signed-in user is linked to, for a route that acts
 * for the caller and takes no client id from them. Null when nobody is signed
 * in (a session opened with a password counts as nobody, see session.ts) or
 * the account is linked to no client. Throws when the link cannot be read.
 */
export async function sessionClientId(): Promise<number | null> {
  const user = await portalUser()
  if (!user) return null
  return linkedClientId(user.id)
}

/**
 * The one check for every portal route that reads or changes a Mindbody
 * client: the caller must be signed in (401 otherwise; a session opened with
 * a password does not count, see session.ts) and `requestedClientId`
 * must be the client they are linked to (403 otherwise; 500 when the link
 * cannot be read). Nothing is asked of Mindbody, whose calls are metered,
 * until this says `ok`.
 *
 * On `ok`, use the `clientId` it returns for the Mindbody call, not the text
 * the caller sent.
 */
export async function authorizeOwnClient(requestedClientId: unknown): Promise<OwnClientAccess> {
  const deny = (status: 400 | 401 | 403 | 500, error: string): OwnClientAccess => ({
    ok: false,
    response: NextResponse.json({ error }, { status }),
  })

  const user = await portalUser()
  if (!user) return deny(401, 'No autorizado')

  if (requestedClientId === null || requestedClientId === undefined || requestedClientId === '') {
    return deny(400, 'Se requiere el ID del cliente')
  }

  const requested = toClientId(requestedClientId)
  if (!requested) return deny(403, 'No autorizado')

  let own: number | null
  try {
    own = await linkedClientId(user.id)
  } catch (err) {
    console.error('Portal: could not read the linked client:', err)
    return deny(500, 'Error al obtener perfil')
  }
  if (requested !== own) return deny(403, 'No autorizado')

  return { ok: true, userId: user.id, clientId: own }
}
