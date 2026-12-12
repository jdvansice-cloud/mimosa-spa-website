import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'
import { readMailerSettings, type MailerSettings } from './settings'

// The mailer's migration (20261212_mailer.sql) is run by hand. Until it is,
// the code that reads the mailer's tables must leave the live site as it was.

/** PostgREST's (PGRST205) and Postgres's (42P01) answers for a table the database does not have. */
const NO_SUCH_TABLE = new Set(['PGRST205', '42P01'])

/** The error is a table or column the database does not have yet: a migration has not been run. */
export function isNotMigrated(error: { code?: string | null } | null | undefined): boolean {
  return NO_SUCH_TABLE.has(error?.code ?? '') || isMissingColumn(error)
}

/**
 * The mailer's settings, or 'not migrated' when its table is not in the
 * database yet. Throws on any other failed read (never passes it off as
 * "every flow off").
 */
export async function readSettingsIfMigrated(db: SupabaseClient): Promise<MailerSettings | 'not migrated'> {
  try {
    return await readMailerSettings(db)
  } catch (e) {
    // readMailerSettings keeps only the message: ask once more for the code.
    const { error } = await db.from('mailer_settings').select('key').limit(1)
    if (isNotMigrated(error)) return 'not migrated'
    throw e
  }
}
