import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The spas where an online card can be picked up: the active rows of
 * gift_card_serial_config except the shop's own series. None unless
 * gc_shop_settings.pickup_enabled is true, and none when either read fails or
 * the column is not there yet (the migration runs after the code ships), so
 * pick-up is simply off in those cases.
 */
export async function pickupBranches(supabase: SupabaseClient): Promise<{ id: string; name: string }[]> {
  // '*' because the column may not exist yet.
  const { data: settings, error } = await supabase.from('gc_shop_settings').select('*').eq('id', 1).single()
  if (error || !settings) return []
  return pickupBranchesFor(supabase, settings)
}

/** The same answer for a settings row already in hand (no second read of it). */
export async function pickupBranchesFor(
  supabase: SupabaseClient,
  settings: { pickup_enabled?: unknown; serial_config_id?: unknown },
): Promise<{ id: string; name: string }[]> {
  if (settings.pickup_enabled !== true) return []
  // With no series of its own the shop's cards cannot be told from a spa's: pick-up stays off.
  if (!settings.serial_config_id) return []

  const { data: rows, error: rowsError } = await supabase
    .from('gift_card_serial_config')
    .select('id, location_name, is_active')
    .order('location_name', { ascending: true })
  if (rowsError || !rows) return []

  return rows
    .filter((r) => r.is_active === true && r.id !== settings.serial_config_id)
    .map((r) => ({ id: r.id as string, name: r.location_name as string }))
}

export interface PickupSpa {
  name: string
  /** gift_card_serial_config.pickup_notify_email; null when unset or the column is not there yet. */
  notifyEmail: string | null
}

/**
 * The spas named by pick-up cards (gift_card_serial_config ids), by id: the
 * name the buyer's texts show and the address that tells the spa a card is
 * waiting. Reads nothing when no id is given, so an order with no pick-up card
 * asks what it always did. '*' because pickup_notify_email may not exist yet.
 * Never throws: a failed read answers with no spa, and the callers fall back
 * to "el spa" and send no spa notice.
 */
export async function pickupSpas(
  supabase: SupabaseClient,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, PickupSpa>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))]
  const spas = new Map<string, PickupSpa>()
  if (wanted.length === 0) return spas
  try {
    const { data, error } = await supabase.from('gift_card_serial_config').select('*').in('id', wanted)
    if (error || !data) {
      console.error('pick-up spas could not be read:', error?.message ?? 'no rows')
      return spas
    }
    for (const r of data as Array<Record<string, unknown>>) {
      const email = typeof r.pickup_notify_email === 'string' && r.pickup_notify_email.trim() ? r.pickup_notify_email.trim() : null
      spas.set(r.id as string, { name: String(r.location_name ?? ''), notifyEmail: email })
    }
  } catch (e) {
    console.error('pick-up spas could not be read:', e instanceof Error ? e.message : e)
  }
  // In the order asked for, so a notice per spa goes out in a stable order.
  return new Map(wanted.filter((id) => spas.has(id)).map((id) => [id, spas.get(id)!]))
}
