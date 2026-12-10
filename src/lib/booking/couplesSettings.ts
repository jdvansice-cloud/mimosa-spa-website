import type { SupabaseClient } from '@supabase/supabase-js'

/** Postgres 42703 / PostgREST PGRST204: the column is not there (migration not run yet). */
export function isMissingColumn(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

/** The ticked treatments' Mindbody ids. [] when the column does not exist yet; throws on any other read error. */
export async function couplesTreatmentIds(supabase: SupabaseClient): Promise<number[]> {
  const { data, error } = await supabase
    .from('treatment_settings')
    .select('mindbody_service_id')
    .eq('couples_enabled', true)
  if (error) {
    if (isMissingColumn(error)) return []
    throw new Error(error.message || `couples read failed (${error.code ?? 'unknown'})`)
  }
  const ids: number[] = []
  for (const row of (data ?? []) as { mindbody_service_id: unknown }[]) {
    const n = Number(row.mindbody_service_id)
    if (row.mindbody_service_id != null && Number.isInteger(n) && n > 0) ids.push(n)
  }
  return ids
}
