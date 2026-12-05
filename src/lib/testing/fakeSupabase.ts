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
 * `col.lt.v` (and `lte`, `gt`, `gte`, compared as text like the methods of the
 * same name), `col.like.pattern`, `col.ilike.pattern` (like, ignoring case), `col.in.(a,b)`, `col.is.null`,
 * `col.not.is.null`, and nested `and(...)` / `or(...)`. Anything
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
  const compared = /^(\w+)\.(lt|lte|gt|gte)\.([^(),]+)$/.exec(expr)
  if (compared) {
    const [, col, operator, v] = compared
    const holds = { lt: (x: string) => x < v, lte: (x: string) => x <= v, gt: (x: string) => x > v, gte: (x: string) => x >= v }
    return (r) => r[col] != null && holds[operator as keyof typeof holds](String(r[col]))
  }
  const like = /^(\w+)\.like\.([^(),]+)$/.exec(expr)
  if (like) {
    const pattern = likePattern(like[2])
    return (r) => typeof r[like[1]] === 'string' && pattern.test(r[like[1]] as string)
  }
  const ilike = /^(\w+)\.ilike\.([^(),]+)$/.exec(expr)
  if (ilike) {
    const pattern = likePattern(ilike[2], 'i')
    return (r) => typeof r[ilike[1]] === 'string' && pattern.test(r[ilike[1]] as string)
  }
  const isNull = /^(\w+)\.(not\.)?is\.null$/.exec(expr)
  if (isNull) return (r) => ((r[isNull[1]] ?? null) === null) !== !!isNull[2]
  const oneOf = /^(\w+)\.in\.\(([^()]*)\)$/.exec(expr)
  if (oneOf) {
    const values = oneOf[2].split(',')
    return (r) => r[oneOf[1]] != null && values.includes(String(r[oneOf[1]]))
  }
  throw new Error(`fakeSupabase: cannot read this filter: ${expr}`)
}

/** `%` and `_` as SQL LIKE reads them; a backslash makes the next character literal. */
function likePattern(pattern: string, flags = ''): RegExp {
  const literal = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '\\' && i + 1 < pattern.length) source += literal(pattern[++i])
    else if (ch === '%') source += '.*'
    else if (ch === '_') source += '.'
    else source += literal(ch)
  }
  return new RegExp(`^${source}$`, flags)
}

/** Numbers compare as numbers, anything else as text (timestamps are ISO strings). */
const atMost = (a: unknown, b: unknown): boolean =>
  typeof a === 'number' && typeof b === 'number' ? a <= b : String(a) <= String(b)

export interface FakeOptions {
  /** What the real table fills in when an insert leaves a column out, per table (a function is asked at each insert). */
  defaults?: Record<string, FakeRow | (() => FakeRow)>
  /** Database functions, by name: what `.rpc(name, args)` answers. */
  rpc?: Record<string, (args: unknown) => unknown>
  /**
   * Asked before every read: true makes that read answer with an error and no
   * rows. `oneRow` is a read of a single row (`.single()`, `.maybeSingle()`).
   */
  readFails?: (table: string, read: { oneRow: boolean }) => boolean
  /**
   * Asked before every write (insert, upsert, update): true makes that write
   * answer with an error, and nothing is stored or changed.
   */
  writeFails?: (table: string, write: { kind: 'insert' | 'upsert' | 'update' }) => boolean
}

export function fakeSupabase(tables: FakeTables, options: FakeOptions = {}): SupabaseClient {
  const from = (table: string) => {
    const filters: Array<(r: FakeRow) => boolean> = []
    let patch: FakeRow | null = null
    let inserted: FakeRow[] | null = null
    // The write this query carries was not taken (see FakeOptions.writeFails).
    let refused = false
    let sort: { col: string; asc: boolean } | null = null
    let max: number | null = null
    // range(from, to): the rows from position `from` on (the `to` end is `max`).
    let skip = 0
    // select('id', { count: 'exact', head: true }): the number of rows, and no rows.
    let counted = false
    let headOnly = false
    // select('id, order_payments!inner(status)') with .eq('order_payments.kind', v):
    // a row is kept only when a row of that table pointing at it passes every
    // filter on `table.column`. The pointer is taken to be this table's name in
    // the singular plus `_id` (orders → order_id). The inner rows themselves
    // are not returned.
    const innerTables: string[] = []
    const innerFilters: Record<string, Array<(r: FakeRow) => boolean>> = {}
    const where = (col: string, test: (v: unknown) => boolean) => {
      const dot = col.indexOf('.')
      if (dot < 0) filters.push((r) => test(r[col]))
      else (innerFilters[col.slice(0, dot)] ??= []).push((r) => test(r[col.slice(dot + 1)]))
      return q
    }
    const hasInnerRows = (r: FakeRow): boolean => {
      const unread = Object.keys(innerFilters).find((t) => !innerTables.includes(t))
      if (unread) throw new Error(`fakeSupabase: a filter on ${unread}.* needs ${unread}!inner(...) in select()`)
      const pointer = `${table.replace(/s$/, '')}_id`
      return innerTables.every((t) =>
        (tables[t] ?? []).some((child) => child[pointer] === r.id && (innerFilters[t] ?? []).every((f) => f(child)))
      )
    }

    const run = (): FakeRow[] => {
      if (inserted) return inserted.map((r) => ({ ...r }))
      let rows = (tables[table] ??= []).filter((r) => filters.every((f) => f(r)) && hasInnerRows(r))
      if (patch) for (const r of rows) Object.assign(r, patch)
      if (sort) {
        const { col, asc } = sort
        rows = [...rows].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (asc ? 1 : -1))
      }
      if (max !== null) rows = rows.slice(skip, skip + max)
      return rows.map((r) => ({ ...r }))
    }

    // A write the database did not take, or a read it did not answer.
    const unanswered = (oneRow: boolean) => {
      if (refused) return { data: null, error: { message: 'the database did not take the write' } }
      return !patch && !inserted && options.readFails?.(table, { oneRow })
        ? { data: null, error: { message: 'the database did not answer' } }
        : null
    }
    const writeIsRefused = (kind: 'insert' | 'upsert' | 'update'): boolean => {
      if (options.writeFails?.(table, { kind })) refused = true
      return refused
    }

    const q = {
      select: (columns?: string, opts?: { count?: string; head?: boolean }) => {
        for (const inner of (columns ?? '').matchAll(/(\w+)!inner\(/g)) innerTables.push(inner[1])
        if (opts?.count) counted = true
        if (opts?.head) headOnly = true
        return q
      },
      // Rows are stored at once and get an id when they bring none.
      insert: (rows: FakeRow | FakeRow[]) => {
        if (writeIsRefused('insert')) return q
        const stored = (tables[table] ??= [])
        inserted = (Array.isArray(rows) ? rows : [rows]).map((r) => {
          const filled = options.defaults?.[table] ?? {}
          const row = { id: `${table}-${stored.length + 1}`, ...(typeof filled === 'function' ? filled() : filled), ...r }
          stored.push(row)
          return row
        })
        return q
      },
      // A row that matches an existing one on every `onConflict` column (the id
      // when none is named) is changed in place; any other is stored as new.
      upsert: (rows: FakeRow | FakeRow[], opts?: { onConflict?: string }) => {
        if (writeIsRefused('upsert')) return q
        const stored = (tables[table] ??= [])
        const keys = (opts?.onConflict ?? 'id').split(',').map((k) => k.trim())
        inserted = (Array.isArray(rows) ? rows : [rows]).map((r) => {
          const existing = stored.find((s) => keys.every((k) => s[k] === r[k]))
          if (existing) return Object.assign(existing, r)
          const filled = options.defaults?.[table] ?? {}
          const row = { id: `${table}-${stored.length + 1}`, ...(typeof filled === 'function' ? filled() : filled), ...r }
          stored.push(row)
          return row
        })
        return q
      },
      update: (p: FakeRow) => {
        if (!writeIsRefused('update')) patch = p
        return q
      },
      eq: (col: string, v: unknown) => where(col, (x) => x === v),
      neq: (col: string, v: unknown) => where(col, (x) => x != null && x !== v),
      is: (col: string, v: unknown) => (filters.push((r) => (r[col] ?? null) === v), q),
      // Only `.not(col, 'is', null)`: anything else throws, so it cannot pass for a filter that matches everything.
      not: (col: string, operator: string, v: unknown) => {
        if (operator !== 'is' || v !== null) throw new Error(`fakeSupabase: cannot read .not(${col}, ${operator}, ${String(v)})`)
        filters.push((r) => (r[col] ?? null) !== null)
        return q
      },
      lt: (col: string, v: unknown) => (filters.push((r) => r[col] != null && String(r[col]) < String(v)), q),
      gt: (col: string, v: unknown) => (filters.push((r) => r[col] != null && String(r[col]) > String(v)), q),
      gte: (col: string, v: unknown) => (filters.push((r) => r[col] != null && String(r[col]) >= String(v)), q),
      lte: (col: string, v: unknown) => (filters.push((r) => r[col] != null && atMost(r[col], v)), q),
      like: (col: string, pattern: string) => where(col, (x) => typeof x === 'string' && likePattern(pattern).test(x)),
      in: (col: string, vs: unknown[]) => where(col, (x) => vs.includes(x)),
      or: (conditions: string) => (filters.push(logicCondition(`or(${conditions})`)), q),
      order: (col: string, o?: { ascending?: boolean }) => {
        sort = { col, asc: o?.ascending !== false }
        return q
      },
      limit: (n: number) => {
        max = n
        return q
      },
      // Rows `from` to `to` inclusive, counting from 0.
      range: (from: number, to: number) => {
        skip = from
        max = to - from + 1
        return q
      },
      single: async () => {
        const failed = unanswered(true)
        if (failed) return failed
        const rows = run()
        return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { message: 'not a single row' } }
      },
      maybeSingle: async () => {
        const failed = unanswered(true)
        if (failed) return failed
        const rows = run()
        return { data: rows[0] ?? null, error: null }
      },
      then: <T>(
        resolve: (v: { data: FakeRow[] | null; error: { message: string } | null; count?: number }) => T,
        reject?: (e: unknown) => T
      ) => {
        const failed = unanswered(false)
        if (failed) return Promise.resolve(failed).then(resolve, reject)
        const rows = run()
        const answer = { data: (headOnly ? null : rows) as FakeRow[], error: null, ...(counted ? { count: rows.length } : {}) }
        return Promise.resolve(answer).then(resolve, reject)
      },
    }
    return q
  }
  // A function nobody defined answers the way PostgREST does, with an error.
  const rpc = async (name: string, args?: unknown) => {
    const fn = options.rpc?.[name]
    return fn ? { data: fn(args), error: null } : { data: null, error: { message: `function ${name} does not exist` } }
  }
  return { from, rpc } as unknown as SupabaseClient
}
