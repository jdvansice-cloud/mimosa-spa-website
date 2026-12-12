import type { SupabaseClient } from '@supabase/supabase-js'
import type { ConsentSource, ConsentStatus } from './types'

// Who said yes or no to offer emails. Rows are only added, never changed: the
// latest row per address is the answer. The consent belongs to the address.

export const CONSENT_WORDING = {
  es: 'Quiero recibir ofertas y novedades de Mimosa por correo',
  en: "I'd like to receive Mimosa offers and news by email",
} as const

/** Lowercased and trimmed; null when it is not a usable address. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  const email = (raw ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+$/.test(email) ? email : null
}

export async function recordConsent(
  db: SupabaseClient,
  c: { email: string; clientId: string | null; status: ConsentStatus; source: ConsentSource; wording?: string | null }
): Promise<void> {
  const email = normalizeEmail(c.email)
  if (!email) throw new Error('recordConsent: not a usable email address')
  const { error } = await db.from('email_consents').insert({
    email,
    client_id: c.clientId,
    status: c.status,
    source: c.source,
    wording: c.wording ?? null,
  })
  if (error) throw new Error(`recordConsent: ${error.message}`)
}

const CONSENT_PAGE = 1000

/** The latest row for an address: its answer, where it came from and when. */
export interface LatestConsent {
  status: ConsentStatus
  source: ConsentSource
  at: string
}

/**
 * The latest answer per address, keyed by the normalized address. Addresses
 * with no row are absent. Throws when any read fails.
 */
export async function latestConsent(db: SupabaseClient, emails: string[]): Promise<Map<string, ConsentStatus>> {
  const rows = await latestConsentRows(db, emails)
  return new Map([...rows].map(([email, v]) => [email, v.status]))
}

/**
 * The latest row per address (status, source, time), keyed by the normalized
 * address. Addresses with no row are absent. Throws when any read fails.
 *
 * The table only grows, and the server cuts every answer at its row cap (1000
 * by default, maybe less): an unpaged read could drop an address's newest row,
 * its "no", and answer with an older "yes". So each group of addresses is read
 * page by page in a fixed order (the unique id last), moving on by the rows
 * actually received, until a page comes back empty: a short page alone cannot
 * tell the end from a cap lower than the page asked for.
 */
export async function latestConsentRows(db: SupabaseClient, emails: string[]): Promise<Map<string, LatestConsent>> {
  const wanted = [...new Set(emails.map(normalizeEmail).filter((e): e is string => e !== null))]
  const latest = new Map<string, LatestConsent>()
  for (let i = 0; i < wanted.length; i += 500) {
    const group = wanted.slice(i, i + 500)
    for (let from = 0; ; ) {
      const { data, error } = await db
        .from('email_consents')
        .select('email, status, source, at')
        .in('email', group)
        .order('email', { ascending: true })
        .order('at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + CONSENT_PAGE - 1)
      if (error) throw new Error(`latestConsent: ${error.message}`)
      const page = (data ?? []) as Array<LatestConsent & { email: string }>
      if (page.length === 0) break
      from += page.length
      for (const row of page) {
        const key = normalizeEmail(row.email)
        if (!key) continue
        const seen = latest.get(key)
        if (!seen || String(row.at) >= String(seen.at)) latest.set(key, { status: row.status, source: row.source, at: row.at })
      }
    }
  }
  return latest
}
