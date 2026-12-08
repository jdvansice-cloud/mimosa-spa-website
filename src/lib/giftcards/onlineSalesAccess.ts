import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Who may open the online sales screens of the admin ("Ventas online", the
 * orders paid on the site, and "Tarjetas online", each gift card sold there).
 *
 *  - full:   an admin with no branch lock. Everything.
 *  - branch: gift card staff locked to the branch the online shop records its
 *            sales at (San Francisco, while the shop's setting says so). Those
 *            sales are in that branch's Mindbody figures, so its desk sees
 *            them and does what needs no payment portal and moves no money.
 *  - view:   gift card staff locked to another branch (Costa del Este, while
 *            the shop records at San Francisco). Customers call either spa
 *            about what they bought on the site, so its desk looks every
 *            online sale up, and does nothing to any of them.
 *  - none:   gift card staff whose branch is not known, and every desk while
 *            the shop's setting names no branch.
 */
export type OnlineSalesAccess = 'full' | 'branch' | 'view' | 'none'

/**
 * The access, and for a branch desk the Mindbody branch it works for: it sees
 * and works on the sales recorded there, not the other branch's (an order with
 * a treatment is recorded at the branch that gives it). The desk that only
 * looks is kept to no branch: it sees every sale, as a full admin does.
 */
export type OnlineSalesScope =
  | { access: 'full' }
  | { access: 'branch'; locationId: number }
  | { access: 'view' }
  | { access: 'none' }

/**
 * The branch is not named here: it is the one in the shop's own setting
 * ("Location ID (registro Mindbody)" in Gift Cards → Tienda Online), so the
 * screens follow the sales if they are ever recorded somewhere else.
 *
 * Throws when the branch or the setting could not be read. Supabase answers
 * `{ data, error }` instead of throwing, and a read that was not answered is
 * neither a yes nor a no: each caller says what it shows then.
 */
export async function onlineSalesScope(
  supabase: SupabaseClient,
  locationConfigId: string | null | undefined
): Promise<OnlineSalesScope> {
  if (!locationConfigId) return { access: 'full' }
  const [branch, shop] = await Promise.all([
    supabase.from('gift_card_serial_config').select('mindbody_location_id').eq('id', locationConfigId).maybeSingle(),
    supabase.from('gc_shop_settings').select('default_mindbody_location_id').eq('id', 1).maybeSingle(),
  ])
  const error = branch.error ?? shop.error
  if (error) throw new Error(`access to the online sales could not be checked: ${error.message}`)
  const own = branch.data?.mindbody_location_id
  const shopBranch = shop.data?.default_mindbody_location_id
  if (own == null || shopBranch == null) return { access: 'none' }
  return own === shopBranch ? { access: 'branch', locationId: Number(own) } : { access: 'view' }
}

/** Only the access (see onlineSalesScope, whose errors it shares). */
export async function onlineSalesAccess(
  supabase: SupabaseClient,
  locationConfigId: string | null | undefined
): Promise<OnlineSalesAccess> {
  return (await onlineSalesScope(supabase, locationConfigId)).access
}

// What the desk of that branch may do. Everything else stays with
// administration: the whole refund (the money back and the note that it was
// recorded in Mindbody), releasing or capturing a hold, closing an order, and
// whatever rests on what the Tilopay portal shows.
const BRANCH_ACTIONS: Record<'order' | 'card', readonly string[]> = {
  // Run a paid order again; confirm a card value they corrected in Mindbody.
  order: ['retry', 'card_value_checked'],
  // Send the card's emails again; post a failed Mindbody sale again.
  // ("resend" is also reachable by any gift card staff, whatever their access,
  // through POST /api/admin/giftcards/orders/[id], from the card page.)
  card: ['resend', 'retry_mindbody'],
}

/**
 * `screen`: 'order' for an order paid on the site, 'card' for a gift card sold there.
 * The desk that only looks ('view') may do none of them.
 */
export function mayDoOnlineSalesAction(access: OnlineSalesAccess, screen: 'order' | 'card', action: string): boolean {
  if (access === 'full') return true
  return access === 'branch' && BRANCH_ACTIONS[screen].includes(action)
}
