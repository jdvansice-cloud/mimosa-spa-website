/**
 * The read named a column the database does not have: a migration has not been
 * run. Postgres answers 42703 (undefined_column) for a selected or filtered
 * column, and PostgREST passes it through; PGRST204 is PostgREST's own "column
 * not in the schema cache", which a write naming the column gets.
 */
export function isMissingColumn(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}
