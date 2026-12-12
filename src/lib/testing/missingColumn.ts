// Test double for a table read before its migration ran: every query on
// gc_orders answers the way PostgREST does when a selected or filtered column
// does not exist (Postgres error 42703, undefined_column, passed through with
// HTTP 400). Test-only: nothing under src/ outside *.test.ts imports this.

import type { SupabaseClient } from '@supabase/supabase-js'

export const UNDEFINED_COLUMN_ERROR = {
  code: '42703',
  message: 'column gc_orders.pickup_config_id does not exist',
  details: null,
  hint: null,
}

export function withoutPickupColumns(client: SupabaseClient, table = 'gc_orders'): SupabaseClient {
  const answer = { data: null, error: UNDEFINED_COLUMN_ERROR }
  const failing = (): unknown =>
    new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') return (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve(answer).then(resolve, reject)
          if (prop === 'single' || prop === 'maybeSingle') return async () => answer
          return () => failing()
        },
      },
    )
  return {
    ...client,
    from: (name: string) => (name === table ? failing() : client.from(name)),
  } as unknown as SupabaseClient
}

/**
 * A table read before ONE migration ran: a `select()` on `table` that names any
 * of `columns` answers undefined_column (42703), like PostgREST; every other
 * query goes to the real double. `asked` collects the column list of each
 * select on that table, in order.
 */
export function withoutColumns(
  client: SupabaseClient,
  table: string,
  columns: string[],
  asked: string[] = []
): SupabaseClient {
  const failing = (answer: unknown): unknown =>
    new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') return (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve(answer).then(resolve, reject)
          if (prop === 'single' || prop === 'maybeSingle') return async () => answer
          return () => failing(answer)
        },
      },
    )
  return {
    ...client,
    from: (name: string) => {
      const real = client.from(name) as unknown as Record<string, (...args: unknown[]) => unknown>
      if (name !== table) return real
      return {
        ...real,
        select: (list?: string, opts?: unknown) => {
          asked.push(list ?? '*')
          const named = (list ?? '').split(',').map((c) => c.trim())
          const missing = columns.find((c) => named.includes(c))
          if (missing) {
            return failing({
              data: null,
              error: { code: '42703', message: `column ${table}.${missing} does not exist`, details: null, hint: null },
            })
          }
          return real.select(list, opts)
        },
      }
    },
  } as unknown as SupabaseClient
}

/**
 * A table before its migration ran: every query on `table` answers the way
 * PostgREST does for a table it does not know (PGRST205, "not in the schema
 * cache"); every other query goes to the real double.
 */
export function withoutTable(client: SupabaseClient, table: string): SupabaseClient {
  const answer = {
    data: null,
    error: { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache`, details: null, hint: null },
  }
  const failing = (): unknown =>
    new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'then') return (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve(answer).then(resolve, reject)
          if (prop === 'single' || prop === 'maybeSingle') return async () => answer
          return () => failing()
        },
      },
    )
  return { ...client, from: (name: string) => (name === table ? failing() : client.from(name)) } as unknown as SupabaseClient
}
