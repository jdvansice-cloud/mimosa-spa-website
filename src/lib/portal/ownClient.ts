import { NextResponse } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import type { User } from '@supabase/supabase-js'
import { createClient as createServerSupabase } from '@/lib/supabase/server'

export type OwnClientAccess =
  | { ok: true; userId: string; clientId: number }
  | { ok: false; response: NextResponse }

/** A Mindbody client id as the portal keeps it: a positive whole number, written in digits only. */
function toClientId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const written = String(value)
  if (!/^\d+$/.test(written)) return null
  const id = Number(written)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * The Mindbody client a signed-in user is linked to: the one in their
 * `profiles` row, read the way /api/portal/client-id reads it (that route is
 * where every page gets the id it then asks for). The user metadata counts
 * only when `profiles` links no client: it is written once, when the account
 * is created, and is not kept up to date for an account that already exists.
 */
async function linkedClientId(user: User): Promise<number | null> {
  const serviceClient = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  const { data: profile, error } = await serviceClient
    .from('profiles')
    .select('mindbody_client_id')
    .eq('id', user.id)
    .maybeSingle<{ mindbody_client_id: number | null }>()
  if (error) throw new Error(error.message)

  return toClientId(profile?.mindbody_client_id) ?? toClientId(user.user_metadata?.mindbody_client_id)
}

/**
 * The one check for every portal route that reads or changes a Mindbody
 * client: the caller must be signed in (401 otherwise) and `requestedClientId`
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

  const supabase = await createServerSupabase()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return deny(401, 'No autorizado')

  if (requestedClientId === null || requestedClientId === undefined || requestedClientId === '') {
    return deny(400, 'Se requiere el ID del cliente')
  }

  const requested = toClientId(requestedClientId)
  if (!requested) return deny(403, 'No autorizado')

  let own: number | null
  try {
    own = await linkedClientId(user)
  } catch (err) {
    // Not knowing the link is not the same as there being none: no falling
    // back to the user metadata, and no answer either way.
    console.error('Portal: could not read the linked client:', err)
    return deny(500, 'Error al obtener perfil')
  }
  if (requested !== own) return deny(403, 'No autorizado')

  return { ok: true, userId: user.id, clientId: own }
}
