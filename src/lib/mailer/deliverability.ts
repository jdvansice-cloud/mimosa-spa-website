import type { SupabaseClient } from '@supabase/supabase-js'
import { chunks, IN_CHUNK, readAll } from './readAll'

// The safety pause (spec §12), below Resend's own limits (0.08% complaints,
// 4% bounces): over the last 7 days, complaints at 0.05% and at least 2 of
// them, or bounces at 3% with at least 50 sent, pause every offer email.

export interface DeliverabilityCounts {
  sent: number
  bounced: number
  complained: number
}

export const WINDOW_DAYS = 7
const COMPLAINT_RATE = 0.0005
const COMPLAINT_MIN = 2
const BOUNCE_RATE = 0.03
const BOUNCE_MIN_SENT = 50

const share = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(2).replace('.', ',')} %` : 'sin envíos')

export function deliverabilityVerdict(c: DeliverabilityCounts): { ok: true } | { ok: false; reason: string } {
  if (c.complained >= COMPLAINT_MIN && c.complained / c.sent >= COMPLAINT_RATE) {
    return {
      ok: false,
      reason: `${c.complained} quejas de spam en ${c.sent} correos enviados en los últimos ${WINDOW_DAYS} días (${share(c.complained, c.sent)})`,
    }
  }
  if (c.sent >= BOUNCE_MIN_SENT && c.bounced / c.sent >= BOUNCE_RATE) {
    return {
      ok: false,
      reason: `${c.bounced} rebotes en ${c.sent} correos enviados en los últimos ${WINDOW_DAYS} días (${share(c.bounced, c.sent)})`,
    }
  }
  return { ok: true }
}

/**
 * The last 7 days of offer emails: how many were sent, and how many of those
 * bounced or drew a complaint (each email counted once). The webhook keeps
 * events for every email the site sends through Resend (receipts, bookings,
 * gift cards too); only the offer emails' own events count here, so the rate
 * is of offer emails. Throws when the database does not answer.
 *
 * When the owner resumed sending within those 7 days (`resumedAt`), the counts
 * start there: what paused the sender before the resume does not pause it again.
 *
 * Events and the lookup of which are offer emails are read whole with readAll
 * (ordered by the unique id, past any row cap of the server), the lookup in
 * groups of IN_CHUNK ids. MailerNotMigrated when a table is not there yet.
 */
export async function deliverabilityCounts(
  db: SupabaseClient,
  now: Date,
  resumedAt: string | null = null
): Promise<DeliverabilityCounts> {
  const weekAgo = now.getTime() - WINDOW_DAYS * 86_400_000
  const resumed = resumedAt ? Date.parse(resumedAt) : NaN
  const since = new Date(Number.isFinite(resumed) ? Math.max(weekAgo, resumed) : weekAgo).toISOString()

  const { count, error } = await db
    .from('email_sends')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'sent')
    .gte('sent_at', since)
  if (error) throw new Error(`deliverabilityCounts: ${error.message}`)

  const events = await readAll<{ resend_id: string; type: string }>('deliverabilityCounts: events', (from, to) =>
    db
      .from('email_events')
      .select('id, resend_id, type')
      .in('type', ['bounced', 'complained'])
      .gte('at', since)
      .order('id', { ascending: true })
      .range(from, to)
  )

  const ids = [...new Set(events.map((e) => e.resend_id))]
  const ours = new Set<string>()
  for (const part of chunks(ids, IN_CHUNK)) {
    const rows = await readAll<{ resend_id: string }>('deliverabilityCounts: offer emails', (from, to) =>
      db.from('email_sends').select('id, resend_id').in('resend_id', part).order('id', { ascending: true }).range(from, to)
    )
    for (const r of rows) ours.add(r.resend_id)
  }

  const emailsWith = (type: string) => new Set(events.filter((e) => e.type === type && ours.has(e.resend_id)).map((e) => e.resend_id)).size
  return { sent: count ?? 0, bounced: emailsWith('bounced'), complained: emailsWith('complained') }
}
