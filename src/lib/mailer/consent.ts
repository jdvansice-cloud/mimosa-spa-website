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

/** The latest answer per address, keyed by the normalized address. Addresses with no row are absent. */
export async function latestConsent(db: SupabaseClient, emails: string[]): Promise<Map<string, ConsentStatus>> {
  const wanted = [...new Set(emails.map(normalizeEmail).filter((e): e is string => e !== null))]
  const latest = new Map<string, { status: ConsentStatus; at: string }>()
  for (let i = 0; i < wanted.length; i += 500) {
    const { data, error } = await db
      .from('email_consents')
      .select('email, status, at')
      .in('email', wanted.slice(i, i + 500))
    if (error) throw new Error(`latestConsent: ${error.message}`)
    for (const row of (data ?? []) as Array<{ email: string; status: ConsentStatus; at: string }>) {
      const key = normalizeEmail(row.email)
      if (!key) continue
      const seen = latest.get(key)
      if (!seen || String(row.at) >= String(seen.at)) latest.set(key, { status: row.status, at: row.at })
    }
  }
  return new Map([...latest].map(([email, v]) => [email, v.status]))
}
