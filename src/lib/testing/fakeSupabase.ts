// Test double for the handful of PostgREST calls the order code makes: an
// in-memory table set where filters, inserts and updates really apply, so a test
// can check what a status-guarded update did (and that a second one did nothing).
// Test-only: nothing under src/ outside *.test.ts imports this.

import type { SupabaseClient } from '@supabase/supabase-js'

export type FakeRow = Record<string, unknown>
export type FakeTables = Record<string, FakeRow[]>

export function fakeSupabase(tables: FakeTables): SupabaseClient {
  const from = (table: string) => {
    const filters: Array<(r: FakeRow) => boolean> = []
    let patch: FakeRow | null = null
    let inserted: FakeRow[] | null = null
    let sort: { col: string; asc: boolean } | null = null
    let max: number | null = null

    const run = (): FakeRow[] => {
      if (inserted) return inserted.map((r) => ({ ...r }))
      let rows = (tables[table] ??= []).filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of rows) Object.assign(r, patch)
      if (sort) {
        const { col, asc } = sort
        rows = [...rows].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (asc ? 1 : -1))
      }
      if (max !== null) rows = rows.slice(0, max)
      return rows.map((r) => ({ ...r }))
    }

    const q = {
      select: () => q,
      // Rows are stored at once and get an id when they bring none.
      insert: (rows: FakeRow | FakeRow[]) => {
        const stored = (tables[table] ??= [])
        inserted = (Array.isArray(rows) ? rows : [rows]).map((r) => {
          const row = { id: `${table}-${stored.length + 1}`, ...r }
          stored.push(row)
          return row
        })
        return q
      },
      update: (p: FakeRow) => {
        patch = p
        return q
      },
      eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), q),
      is: (col: string, v: unknown) => (filters.push((r) => (r[col] ?? null) === v), q),
      lt: (col: string, v: unknown) => (filters.push((r) => r[col] != null && String(r[col]) < String(v)), q),
      gte: (col: string, v: unknown) => (filters.push((r) => r[col] != null && String(r[col]) >= String(v)), q),
      in: (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), q),
      order: (col: string, o?: { ascending?: boolean }) => {
        sort = { col, asc: o?.ascending !== false }
        return q
      },
      limit: (n: number) => {
        max = n
        return q
      },
      single: async () => {
        const rows = run()
        return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { message: 'not a single row' } }
      },
      maybeSingle: async () => {
        const rows = run()
        return { data: rows[0] ?? null, error: null }
      },
      then: <T>(resolve: (v: { data: FakeRow[]; error: null }) => T, reject?: (e: unknown) => T) =>
        Promise.resolve({ data: run(), error: null }).then(resolve, reject),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}
