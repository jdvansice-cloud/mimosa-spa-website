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

  const { data: rows, error: rowsError } = await supabase
    .from('gift_card_serial_config')
    .select('id, location_name, is_active')
    .order('location_name', { ascending: true })
  if (rowsError || !rows) return []

  return rows
    .filter((r) => r.is_active === true && r.id !== settings.serial_config_id)
    .map((r) => ({ id: r.id as string, name: r.location_name as string }))
}
