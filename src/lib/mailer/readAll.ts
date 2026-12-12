import { isNotMigrated } from './migrated'

// How the mailer reads its tables (the planner, the nightly sync and the admin
// page): every row, page by page, and a missing table told apart from any
// other failure. One copy, so the paging rule cannot drift between readers.

/** The mailer's tables or columns are not in the database yet (its migration has not been run). */
export class MailerNotMigrated extends Error {}

export type DbError = { code?: string | null; message: string }
type Page<T> = PromiseLike<{ data: T[] | null; error: DbError | null }>

/** Rows asked for per request. The server may answer fewer (its own cap): readAll does not rely on getting them. */
export const READ_PAGE = 1000

/** MailerNotMigrated for a table or column the database does not have; otherwise an Error naming what failed. */
export function fail(error: DbError, what: string): never {
  if (isNotMigrated(error)) throw new MailerNotMigrated(what)
  throw new Error(`${what}: ${error.message}`)
}

export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * Every row of a read, page by page in a fixed order (a unique column last),
 * moving on by the rows received until a page comes back empty: a short page
 * alone cannot tell the end from a server cap lower than the page asked for.
 * `page(from, to)` is the query with `.range(from, to)`. Throws on any failed page.
 */
export async function readAll<T>(what: string, page: (from: number, to: number) => unknown): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; ) {
    const { data, error } = await (page(from, from + READ_PAGE - 1) as Page<T>)
    if (error) fail(error, what)
    const rows = data ?? []
    if (rows.length === 0) return out
    out.push(...rows)
    from += rows.length
  }
}
