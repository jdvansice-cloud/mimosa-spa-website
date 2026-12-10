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

/** The admin's one save. Writes every row with couples_enabled; when the database says the column is missing, writes them again without it. */
export async function saveTreatmentSettings(
  supabase: SupabaseClient,
  rows: Array<Record<string, unknown> & { mindbody_service_id: number; couples_enabled?: boolean }>,
): Promise<{ data: unknown[] | null; error: { message: string } | null; couplesPending: boolean }> {
  const options = { onConflict: 'mindbody_service_id', ignoreDuplicates: false }
  const first = await supabase.from('treatment_settings').upsert(rows, options).select()
  if (!first.error) return { data: first.data, error: null, couplesPending: false }
  if (!isMissingColumn(first.error)) return { data: null, error: first.error, couplesPending: false }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const withoutCouples = rows.map(({ couples_enabled, ...rest }) => rest)
  const second = await supabase.from('treatment_settings').upsert(withoutCouples, options).select()
  return { data: second.data, error: second.error, couplesPending: !second.error }
}
