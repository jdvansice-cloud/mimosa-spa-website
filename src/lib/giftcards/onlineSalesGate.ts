import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { mayDoOnlineSalesAction, onlineSalesScope, type OnlineSalesScope } from './onlineSalesAccess'

/**
 * Either the answer to send back, or what the caller may do on these screens:
 * everything, the work of one branch's desk on the sales recorded there
 * (`locationId`, the Mindbody branch), or looking at every sale and nothing
 * else ('view', the other branch's desk).
 *
 * `reason` says why a desk was refused for who it is, not for what it asked:
 * it has no access to the online sales, or it only looks at them.
 */
export type OnlineSalesGate =
  | { refused: NextResponse; access?: undefined; reason?: 'no_online_access' | 'view_only' }
  | { refused: null; access: 'full' }
  | { refused: null; access: 'branch'; locationId: number }
  | { refused: null; access: 'view' }

/** The answer for a sale that is another branch's. Nothing was done to it. */
export const otherBranchSale = () =>
  NextResponse.json({ error: 'Este pedido se registró en otra sucursal. Lo revisa administración.' }, { status: 403 })

/**
 * The door of the APIs behind the online sales screens ("Ventas online",
 * "Tarjetas online"): `refused` is what to send back when the signed-in admin
 * may not go on.
 *
 * Asked before anything is read or done, so a refusal leaves everything as it
 * was. An access that could not be checked is a refusal that says so: it is
 * not taken for a yes (the list would show every order) nor for a no.
 *
 * With `act` (an action route), the desk that only looks is refused whatever
 * the action is. Without it (a list), that desk goes on.
 */
export async function onlineSalesGate(
  supabase: SupabaseClient,
  ctx: { locationConfigId?: string | null },
  act?: { screen: 'order' | 'card'; action: string }
): Promise<OnlineSalesGate> {
  let scope: OnlineSalesScope
  try {
    scope = await onlineSalesScope(supabase, ctx.locationConfigId)
  } catch (e) {
    console.error('online sales:', e instanceof Error ? e.message : e)
    return {
      refused: NextResponse.json(
        { error: 'No se pudo comprobar tu acceso a las ventas online. No se hizo ningún cambio: intenta de nuevo en unos segundos.' },
        { status: 500 }
      ),
    }
  }
  if (scope.access === 'none') {
    return {
      refused: NextResponse.json({ error: 'Tu usuario no tiene acceso a las ventas online.' }, { status: 403 }),
      reason: 'no_online_access',
    }
  }
  if (act && scope.access === 'view') {
    return {
      refused: NextResponse.json(
        { error: 'Este usuario solo puede consultar las ventas online. No se hizo ningún cambio: los cambios los hace la gerencia.' },
        { status: 403 }
      ),
      reason: 'view_only',
    }
  }
  if (act && !mayDoOnlineSalesAction(scope.access, act.screen, act.action)) {
    return { refused: NextResponse.json({ error: 'Esta acción la hace administración.' }, { status: 403 }) }
  }
  return { refused: null, ...scope }
}
