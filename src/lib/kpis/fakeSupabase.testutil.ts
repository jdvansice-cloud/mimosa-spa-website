// Test helper: an in-memory stand-in for the Supabase client, enough for the
// KPI readers. Tables and views are plain arrays; filters work on real values
// (dotted columns such as "sale.sale_date" read the embedded row), so a reader
// that forgets a filter gets the wrong rows, as it would for real. A read gets
// back only the columns it selected, so a reader that forgets a column gets a
// row without it, as it would for real. Rows come back in the order the read
// asked for, so a reader that shows them as they come shows the database's
// order, not the order the test data was typed in. A filter the stand-in
// cannot apply throws: silently ignoring it would let a broken reader pass.
//
// Not the same helper as src/lib/testing/fakeSupabase.ts (the order code's):
// that one has no embedded rows and no missing-view answer.

type Row = Record<string, unknown>
export interface FakeError { code?: string; message: string }
export type FakeTable = Row[] | { error: FakeError }

/** What PostgREST answers for a table or view that does not exist. */
export const MISSING_RELATION = (name: string): FakeError => ({
  code: 'PGRST205',
  message: `Could not find the table 'public.${name}' in the schema cache`,
})

const valueAt = (row: Row, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Row)[k]), row)

/** Splits "a,b,sale:mb_sales!inner(c,d)" at its top-level commas. */
function splitColumns(columns: string): string[] {
  const out: string[] = []
  let depth = 0
  let part = ''
  for (const ch of columns) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(part.trim())
      part = ''
    } else part += ch
  }
  if (part.trim()) out.push(part.trim())
  return out
}

/** The row as PostgREST would give it back for that select. */
function project(row: Row, columns: string): Row {
  const out: Row = {}
  for (const part of splitColumns(columns)) {
    if (part === '*') {
      Object.assign(out, row)
      continue
    }
    const open = part.indexOf('(')
    if (open === -1) {
      if (part in row) out[part] = row[part]
      continue
    }
    // An embedded row: "alias:table!inner(columns)" or "table(columns)".
    const head = part.slice(0, open)
    const key = (head.includes(':') ? head.split(':')[0] : head.split('!')[0]).trim()
    const inner = part.slice(open + 1, part.lastIndexOf(')'))
    const value = row[key]
    out[key] = Array.isArray(value)
      ? value.map(v => project(v as Row, inner))
      : value == null
        ? null
        : project(value as Row, inner)
  }
  return out
}

/** A SQL "like" pattern as a test. */
const like = (pattern: string) => {
  const re = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`)
  return (value: unknown) => typeof value === 'string' && re.test(value)
}

/** Postgres order for the values the test data holds; a missing value goes last. */
const compare = (a: unknown, b: unknown): number => {
  if (a === b) return 0
  if (a == null) return 1
  if (b == null) return -1
  return (a as never) < (b as never) ? -1 : 1
}

/** PostgREST's list form, ("a","b"), as values. */
const listOf = (text: string) =>
  text.replace(/^\(|\)$/g, '').split(',').map(v => v.trim().replace(/^"|"$/g, ''))

export function fakeSupabase(tables: Record<string, FakeTable>) {
  /** Every table or view asked for, in order. */
  const reads: string[] = []
  /** The columns each read selected, in order. */
  const selects: Array<{ table: string; columns: string }> = []

  function from(name: string) {
    reads.push(name)
    const table = tables[name]
    const filters: Array<(r: Row) => boolean> = []
    const orders: Array<{ column: string; ascending: boolean }> = []
    let window: [number, number] | null = null
    let single = false
    let columns = '*'

    const run = () => {
      if (table === undefined) return { data: null, error: MISSING_RELATION(name) }
      if (!Array.isArray(table)) return { data: null, error: table.error }
      let rows = table.filter(r => filters.every(f => f(r)))
      // Array.sort is stable: rows that tie keep the order of the test data.
      if (orders.length) rows = [...rows].sort((a, b) => {
        for (const o of orders) {
          const c = compare(valueAt(a, o.column), valueAt(b, o.column))
          if (c !== 0) return o.ascending ? c : -c
        }
        return 0
      })
      if (window) rows = rows.slice(window[0], window[1] + 1)
      rows = rows.map(r => project(r, columns))
      return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null }
    }

    const cmp = (test: (a: never, b: never) => boolean) => (col: string, v: unknown) => {
      filters.push(r => test(valueAt(r, col) as never, v as never))
      return builder
    }

    const same = () => builder

    const known: Record<string, unknown> = {
      select: (cols = '*') => {
        columns = cols
        selects.push({ table: name, columns: cols })
        return builder
      },
      eq: cmp((a, b) => a === b),
      neq: cmp((a, b) => a !== b),
      gte: cmp((a, b) => a >= b),
      lte: cmp((a, b) => a <= b),
      gt: cmp((a, b) => a > b),
      lt: cmp((a, b) => a < b),
      in: (col: string, values: unknown[]) => {
        filters.push(r => values.includes(valueAt(r, col)))
        return builder
      },
      not: (col: string, op: string, value: unknown) => {
        if (op === 'like') {
          const matches = like(String(value))
          filters.push(r => !matches(valueAt(r, col)))
        } else if (op === 'in') {
          const values = listOf(String(value))
          filters.push(r => !values.includes(String(valueAt(r, col))))
        } else {
          throw new Error(`fakeSupabase (KPI tests) cannot apply .not(…, '${op}', …): teach it before relying on it`)
        }
        return builder
      },
      range: (a: number, b: number) => {
        window = [a, b]
        return builder
      },
      maybeSingle: () => {
        single = true
        return builder
      },
      order: (column: string, options: { ascending?: boolean } = {}) => {
        const other = Object.keys(options).find(k => k !== 'ascending')
        if (other) throw new Error(`fakeSupabase (KPI tests) cannot apply .order(…, { ${other} }): teach it before relying on it`)
        orders.push({ column, ascending: options.ascending !== false })
        return builder
      },
      // The test data is small.
      limit: same,
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    }

    const builder: unknown = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (typeof prop !== 'string') return undefined
          if (prop in known) return known[prop]
          return () => {
            throw new Error(`fakeSupabase (KPI tests) cannot apply .${prop}(): teach it before relying on it`)
          }
        },
      }
    )
    return builder
  }

  return { from, reads, selects }
}
