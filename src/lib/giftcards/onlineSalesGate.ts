import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { mayDoOnlineSalesAction, onlineSalesAccess } from './onlineSalesAccess'

/** Either the answer to send back, or what the caller may do on these screens. */
export type OnlineSalesGate =
  | { refused: NextResponse; access?: undefined }
  | { refused: null; access: 'full' | 'branch' }

/**
 * The door of the APIs behind the online sales screens ("Ventas online",
 * "Tarjetas online"): `refused` is what to send back when the signed-in admin
 * may not go on.
 *
 * Asked before anything is read or done, so a refusal leaves everything as it
 * was. An access that could not be checked is a refusal that says so: it is
 * not taken for a yes (the list would show every order) nor for a no.
 */
export async function onlineSalesGate(
  supabase: SupabaseClient,
  ctx: { locationConfigId?: string | null },
  act?: { screen: 'order' | 'card'; action: string }
): Promise<OnlineSalesGate> {
  let access: Awaited<ReturnType<typeof onlineSalesAccess>>
  try {
    access = await onlineSalesAccess(supabase, ctx.locationConfigId)
  } catch (e) {
    console.error('online sales:', e instanceof Error ? e.message : e)
    return {
      refused: NextResponse.json(
        { error: 'No se pudo comprobar tu acceso a las ventas online. No se hizo ningún cambio: intenta de nuevo en unos segundos.' },
        { status: 500 }
      ),
    }
  }
  if (access === 'none') {
    return { refused: NextResponse.json({ error: 'Tu usuario no tiene acceso a las ventas online.' }, { status: 403 }) }
  }
  if (act && !mayDoOnlineSalesAction(access, act.screen, act.action)) {
    return { refused: NextResponse.json({ error: 'Esta acción la hace administración.' }, { status: 403 }) }
  }
  return { refused: null, access }
}
