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
