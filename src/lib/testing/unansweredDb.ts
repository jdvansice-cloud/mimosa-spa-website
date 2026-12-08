// Test double for `@supabase/supabase-js` in tests about what a cached reader
// lets the cache keep (used with keptDataCache.ts): a database whose reads can
// stop being answered in each way a reader has to treat as "not read", and that
// says which reads reached it.
// The state is this module's, as in keptDataCache.ts: a test mocks the package
// with `supabaseModule`, calls `startDb` before each test and flips `db`.
// Test-only: nothing under src/ outside *.test.ts imports this.

import { fakeSupabase, type FakeTables } from './fakeSupabase'
import { withoutColumns } from './missingColumn'

export const db = {
  tables: {} as FakeTables,
  /** The database answers with an error: every read (true), or the reads of the tables named. */
  down: false as boolean | string[],
  /** The client cannot be built at all: the read throws instead of answering. */
  unreachable: false,
  /** Every read answers with neither rows nor an error. */
  blank: false,
  /** Tables the database does not have: a read of one is answered the way PostgREST answers it. */
  missing: [] as string[],
  /** Columns the database does not have, as [table, column]: a select naming one answers 42703. */
  missingColumns: [] as Array<[string, string]>,
  /** The table of each read that reached the database, in order. */
  reads: [] as string[],
}

/** A database that answers, holding these tables: call it before each test. */
export function startDb(tables: FakeTables) {
  db.tables = tables
  db.down = false
  db.unreachable = false
  db.blank = false
  db.missing = []
  db.missingColumns = []
  db.reads = []
}

/** The ways a read comes back with nothing usable, and what ends each. */
export const failedReads: Array<[string, { fail: () => void; recover: () => void }]> = [
  ['the database answers with an error', { fail: () => (db.down = true), recover: () => (db.down = false) }],
  ['the read throws', { fail: () => (db.unreachable = true), recover: () => (db.unreachable = false) }],
  ['the answer has neither rows nor an error', { fail: () => (db.blank = true), recover: () => (db.blank = false) }],
]

type Answer = { data: null; error: { code?: string; message: string } | null }

/** A query that takes any filter and answers the same thing whatever was asked. */
function answering(answer: Answer, asked: () => void = () => {}) {
  const q: unknown = new Proxy(
    {},
    {
      get: (_target, method) => {
        if (method === 'then')
          return (resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) => {
            asked()
            return Promise.resolve(answer).then(resolve, reject)
          }
        if (method === 'single' || method === 'maybeSingle')
          return async () => {
            asked()
            return answer
          }
        return () => q
      },
    }
  )
  return q
}

export const supabaseModule = {
  createClient: () => {
    if (db.unreachable) throw new TypeError('fetch failed')
    // PostgREST does not answer a read this way; a reader must still not keep it.
    if (db.blank) return { from: () => answering({ data: null, error: null }) }
    const real = fakeSupabase(db.tables, {
      readFails: (table) => {
        db.reads.push(table)
        return db.down === true || (Array.isArray(db.down) && db.down.includes(table))
      },
    })
    let client = real
    for (const [table, column] of db.missingColumns) client = withoutColumns(client, table, [column])
    return {
      from: (table: string) =>
        db.missing.includes(table)
          ? // Status 404 with this body: read from the live API on 2026-12-04, asking for a table that does not exist.
            answering(
              { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` } },
              () => db.reads.push(table)
            )
          : client.from(table),
    }
  },
}
