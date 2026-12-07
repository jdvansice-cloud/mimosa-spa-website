// Test helper: an in-memory stand-in for the Supabase client, enough for the
// KPI readers. Tables and views are plain arrays; filters work on real values
// (dotted columns such as "sale.sale_date" read the embedded row), so a reader
// that forgets a filter gets the wrong rows, as it would for real.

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

export function fakeSupabase(tables: Record<string, FakeTable>) {
  /** Every table or view asked for, in order. */
  const reads: string[] = []

  function from(name: string) {
    reads.push(name)
    const table = tables[name]
    const filters: Array<(r: Row) => boolean> = []
    let window: [number, number] | null = null
    let single = false

    const run = () => {
      if (table === undefined) return { data: null, error: MISSING_RELATION(name) }
      if (!Array.isArray(table)) return { data: null, error: table.error }
      let rows = table.filter(r => filters.every(f => f(r)))
      if (window) rows = rows.slice(window[0], window[1] + 1)
      return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null }
    }

    const cmp = (test: (a: never, b: never) => boolean) => (col: string, v: unknown) => {
      filters.push(r => test(valueAt(r, col) as never, v as never))
      return builder
    }

    const known: Record<string, unknown> = {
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
      range: (a: number, b: number) => {
        window = [a, b]
        return builder
      },
      maybeSingle: () => {
        single = true
        return builder
      },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    }

    // select, order, limit, not… change nothing here.
    const builder: unknown = new Proxy({}, { get: (_t, prop: string) => known[prop] ?? (() => builder) })
    return builder
  }

  return { from, reads }
}
