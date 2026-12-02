// Test double for the handful of PostgREST calls the order code makes: an
// in-memory table set where filters, inserts and updates really apply, so a test
// can check what a status-guarded update did (and that a second one did nothing).
// Test-only: nothing under src/ outside *.test.ts imports this.

import type { SupabaseClient } from '@supabase/supabase-js'

export type FakeRow = Record<string, unknown>
export type FakeTables = Record<string, FakeRow[]>

/** Splits "a,and(b,c),d" on the commas that are not inside parentheses. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++
    else if (list[i] === ')') depth--
    else if (list[i] === ',' && depth === 0) {
      parts.push(list.slice(start, i))
      start = i + 1
    }
  }
  parts.push(list.slice(start))
  return parts
}

/**
 * One condition of PostgREST's logic syntax, as passed to `.or()`: `col.eq.v`,
 * `col.in.(a,b)`, `col.is.null`, `col.not.is.null`, and nested `and(...)` /
 * `or(...)`. Anything
 * else throws, so a filter this double cannot read fails the test instead of
 * matching everything.
 */
function logicCondition(expr: string): (r: FakeRow) => boolean {
  const group = /^(and|or)\((.*)\)$/.exec(expr)
  if (group) {
    const parts = splitTopLevel(group[2]).map(logicCondition)
    return group[1] === 'and' ? (r) => parts.every((p) => p(r)) : (r) => parts.some((p) => p(r))
  }
  const eq = /^(\w+)\.eq\.([^(),]+)$/.exec(expr)
  if (eq) return (r) => r[eq[1]] != null && String(r[eq[1]]) === eq[2]
  const isNull = /^(\w+)\.(not\.)?is\.null$/.exec(expr)
  if (isNull) return (r) => ((r[isNull[1]] ?? null) === null) !== !!isNull[2]
  const oneOf = /^(\w+)\.in\.\(([^()]*)\)$/.exec(expr)
  if (oneOf) {
    const values = oneOf[2].split(',')
    return (r) => r[oneOf[1]] != null && values.includes(String(r[oneOf[1]]))
  }
  throw new Error(`fakeSupabase: cannot read this filter: ${expr}`)
}

export function fakeSupabase(tables: FakeTables): SupabaseClient {
  const from = (table: string) => {
    const filters: Array<(r: FakeRow) => boolean> = []
    let patch: FakeRow | null = null
    let inserted: FakeRow[] | null = null
    let sort: { col: string; asc: boolean } | null = null
    let max: number | null = null
    // select('id', { count: 'exact', head: true }): the number of rows, and no rows.
    let counted = false
    let headOnly = false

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
      select: (_columns?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count) counted = true
        if (opts?.head) headOnly = true
        return q
      },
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
      or: (conditions: string) => (filters.push(logicCondition(`or(${conditions})`)), q),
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
      then: <T>(resolve: (v: { data: FakeRow[]; error: null; count?: number }) => T, reject?: (e: unknown) => T) => {
        const rows = run()
        const answer = { data: (headOnly ? null : rows) as FakeRow[], error: null, ...(counted ? { count: rows.length } : {}) }
        return Promise.resolve(answer).then(resolve, reject)
      },
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}
