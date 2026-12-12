import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, panamaToday } from '@/lib/bookingPanel/dates'
import { isNotMigrated } from './migrated'
import { MAILER_FLOWS } from './settings'
import type { ConsentSource, MailerFlow, SendStatus } from './types'

// The admin page's numbers (/admin/correos): what each flow's emails did, the
// comparison group, today's queue, the yeses, and the Arrocha code. The pure
// counts first, then the reads that feed them. Nothing here names a person.

export interface FlowResult {
  flow: MailerFlow
  sent: number
  delivered: number
  opened: number
  clicked: number
  booked: number
  visited30: number
  holdout: number
  holdoutVisited30: number
}

export interface ResultSend {
  client_id: string
  flow: MailerFlow
  status: SendStatus
  sent_at: string | null
  created_at: string
  offer_code: string | null
  resend_id: string | null
  skip_reason?: string | null
}

/** A Completed or Arrived appointment: the client's id and its date (YYYY-MM-DD, Panama). */
export interface CompletedVisit {
  client_id: string
  date: string
}

const VISIT_DAYS = 30
const VISIT_STATUSES = ['Completed', 'Arrived']

/** The Panama date of a stored time. */
const panamaDate = (iso: string) => panamaToday(new Date(iso))

function visitsByClient(visits: CompletedVisit[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const v of visits) {
    const id = String(v.client_id)
    const dates = out.get(id)
    if (dates) dates.push(v.date)
    else out.set(id, [v.date])
  }
  return out
}

/** The client has a visit on a day from `first` to `last` (YYYY-MM-DD, both included). */
const visitedBetween = (visits: Map<string, string[]>, clientId: string, first: string, last: string) =>
  (visits.get(String(clientId)) ?? []).some((d) => d >= first && d <= last)

/**
 * Per flow (birthday, second visit, win-back, in that order): the emails sent
 * (status 'sent' only: a row the sender claimed but never marked, 'failed' +
 * 'sending', may or may not have gone and is not counted), how many of them
 * were delivered, opened and clicked (each email once, however many events),
 * how many had their offer code used, and the comparison group.
 *
 * A row counts as a visit when its client has a Completed or Arrived visit
 * from the day after the row was written (Panama date) up to 30 days after:
 * a visit the same day was most likely booked before the email. The same
 * window for both groups, so their rates compare.
 */
export function flowResults(i: {
  sends: ResultSend[]
  events: Array<{ resend_id: string; type: string }>
  uses: Array<{ code: string }>
  completedVisits: CompletedVisit[]
}): FlowResult[] {
  const used = new Set(i.uses.map((u) => u.code))
  const eventsOf = new Map<string, Set<string>>()
  for (const e of i.events) {
    const types = eventsOf.get(e.resend_id)
    if (types) types.add(e.type)
    else eventsOf.set(e.resend_id, new Set([e.type]))
  }
  const visits = visitsByClient(i.completedVisits)
  const cameBack = (r: ResultSend) => {
    const written = panamaDate(r.created_at)
    return visitedBetween(visits, r.client_id, addDays(written, 1), addDays(written, VISIT_DAYS))
  }

  return MAILER_FLOWS.map((flow) => {
    const rows = i.sends.filter((s) => s.flow === flow)
    const sent = rows.filter((s) => s.status === 'sent')
    const held = rows.filter((s) => s.status === 'holdout')
    const emails = [...new Set(sent.flatMap((s) => (s.resend_id ? [s.resend_id] : [])))]
    const withEvent = (type: string) => emails.filter((id) => eventsOf.get(id)?.has(type)).length
    return {
      flow,
      sent: sent.length,
      delivered: withEvent('delivered'),
      opened: withEvent('opened'),
      clicked: withEvent('clicked'),
      booked: sent.filter((s) => s.offer_code !== null && used.has(s.offer_code)).length,
      visited30: sent.filter(cameBack).length,
      holdout: held.length,
      holdoutVisited30: held.filter(cameBack).length,
    }
  })
}

export interface QueueCount {
  queued: number
  sent: number
  /** Claimed by the sender ('failed' + 'sending') and never marked: it may have gone. Never a failure. */
  maybeSent: number
  failed: number
  skipped: number
  holdout: number
}

/** Rows per flow by status. A row of a flow the mailer does not know is left out. */
export function queueCounts(rows: Array<{ flow: string; status: string; skip_reason: string | null }>): Record<MailerFlow, QueueCount> {
  const out = Object.fromEntries(
    MAILER_FLOWS.map((f) => [f, { queued: 0, sent: 0, maybeSent: 0, failed: 0, skipped: 0, holdout: 0 }])
  ) as Record<MailerFlow, QueueCount>
  for (const r of rows) {
    const c = out[r.flow as MailerFlow]
    if (!c) continue
    if (r.status === 'failed' && r.skip_reason === 'sending') c.maybeSent++
    else if (r.status in c) c[r.status as keyof QueueCount]++
  }
  return out
}

export interface CampaignOffer {
  code: string
  offer_name: string
  valid_until: string
  active: boolean | null
  weekdays: number[] | null
  promotion_id: string | null
  created_at: string | null
}

export interface CampaignResult {
  code: string
  offerName: string
  validUntil: string
  active: boolean
  weekdays: number[]
  promotionId: string | null
  /** Clients who booked with the code (one use per client). */
  uses: number
  /** Of those, the ones with a Completed or Arrived visit from the day of the use up to 30 days after. */
  visited30: number
}

/** Each campaign code with its uses and the clients who came. Same order as `offers`. */
export function campaignResults(i: {
  offers: CampaignOffer[]
  uses: Array<{ code: string; client_id: string; used_at: string | null }>
  completedVisits: CompletedVisit[]
}): CampaignResult[] {
  const visits = visitsByClient(i.completedVisits)
  return i.offers.map((o) => {
    const uses = i.uses.filter((u) => u.code === o.code)
    const came = uses.filter((u) => {
      if (!u.used_at) return false
      const day = panamaDate(u.used_at)
      return visitedBetween(visits, u.client_id, day, addDays(day, VISIT_DAYS))
    })
    return {
      code: o.code,
      offerName: o.offer_name,
      validUntil: String(o.valid_until).slice(0, 10),
      active: o.active !== false,
      weekdays: o.weekdays ?? [],
      promotionId: o.promotion_id,
      uses: uses.length,
      visited30: came.length,
    }
  })
}

// ---------- reads ----------

/** The mailer's tables are not in the database yet (its migration has not been run). */
export class MailerNotMigrated extends Error {}

type DbError = { code?: string | null; message: string }
type Page<T> = PromiseLike<{ data: T[] | null; error: DbError | null }>

const PAGE = 1000
/** Ids per `.in()` filter: 200 uuids keep the request line near 8 KB. */
const IN_CHUNK = 200

function fail(error: DbError, what: string): never {
  if (isNotMigrated(error)) throw new MailerNotMigrated(what)
  throw new Error(`${what}: ${error.message}`)
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * Every row of a read, page by page in a fixed order (a unique column last),
 * moving on by the rows received until a page comes back empty: a short page
 * alone cannot tell the end from a server cap lower than the page asked for.
 */
async function readAll<T>(what: string, page: (from: number, to: number) => unknown): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; ) {
    const { data, error } = await (page(from, from + PAGE - 1) as Page<T>)
    if (error) fail(error, what)
    const rows = data ?? []
    if (rows.length === 0) return out
    out.push(...rows)
    from += rows.length
  }
}

async function readCompletedVisits(db: SupabaseClient, clientIds: string[], from: string): Promise<CompletedVisit[]> {
  const out: CompletedVisit[] = []
  for (const part of chunks([...new Set(clientIds.map(String))], IN_CHUNK)) {
    const rows = await readAll<{ client_id: string; start_datetime: string }>('visits', (f, t) =>
      db
        .from('mb_appointments')
        .select('id, client_id, start_datetime')
        .in('client_id', part)
        .in('status', VISIT_STATUSES)
        .gte('start_datetime', from)
        .order('id')
        .range(f, t)
    )
    // start_datetime is the spa's own clock: its first 10 characters are the Panama date.
    for (const r of rows) out.push({ client_id: String(r.client_id), date: String(r.start_datetime).slice(0, 10) })
  }
  return out
}

/** Today's rows (scheduled for today in Panama), per flow and status. */
export async function readTodayQueue(db: SupabaseClient, now: Date): Promise<{ date: string; counts: Record<MailerFlow, QueueCount> }> {
  const date = panamaToday(now)
  // Panama is UTC-5 all year: its day runs from 05:00 UTC to 05:00 UTC.
  const start = `${date}T05:00:00.000Z`
  const end = `${addDays(date, 1)}T05:00:00.000Z`
  const rows = await readAll<{ flow: string; status: string; skip_reason: string | null }>('today', (f, t) =>
    db
      .from('email_sends')
      .select('id, flow, status, skip_reason')
      .gte('scheduled_for', start)
      .lt('scheduled_for', end)
      .order('id')
      .range(f, t)
  )
  return { date, counts: queueCounts(rows) }
}

/** flowResults over the rows written in the last 7 and the last 30 days. */
export async function readFlowResults(db: SupabaseClient, now: Date): Promise<{ days7: FlowResult[]; days30: FlowResult[] }> {
  const since30 = new Date(now.getTime() - 30 * 86_400_000)
  const since7 = now.getTime() - 7 * 86_400_000
  const sends = await readAll<ResultSend>('results', (f, t) =>
    db
      .from('email_sends')
      .select('id, client_id, flow, status, skip_reason, sent_at, created_at, offer_code, resend_id')
      .gte('created_at', since30.toISOString())
      .order('id')
      .range(f, t)
  )

  const resendIds = [...new Set(sends.flatMap((s) => (s.status === 'sent' && s.resend_id ? [s.resend_id] : [])))]
  const events: Array<{ resend_id: string; type: string }> = []
  for (const part of chunks(resendIds, IN_CHUNK)) {
    events.push(
      ...(await readAll<{ resend_id: string; type: string }>('events', (f, t) =>
        db
          .from('email_events')
          .select('id, resend_id, type')
          .in('resend_id', part)
          .in('type', ['delivered', 'opened', 'clicked'])
          .order('id')
          .range(f, t)
      ))
    )
  }

  const codes = [...new Set(sends.flatMap((s) => (s.status === 'sent' && s.offer_code ? [s.offer_code] : [])))]
  const uses: Array<{ code: string }> = []
  for (const part of chunks(codes, IN_CHUNK)) {
    uses.push(
      ...(await readAll<{ code: string }>('code uses', (f, t) =>
        db.from('email_offer_uses').select('code, client_id').in('code', part).order('code').order('client_id').range(f, t)
      ))
    )
  }

  const counted = sends.filter((s) => s.status === 'sent' || s.status === 'holdout')
  const completedVisits = counted.length
    ? await readCompletedVisits(db, counted.map((s) => s.client_id), panamaToday(since30))
    : []

  const recent = sends.filter((s) => Date.parse(s.created_at) >= since7)
  return {
    days7: flowResults({ sends: recent, events, uses, completedVisits }),
    days30: flowResults({ sends, events, uses, completedVisits }),
  }
}

/** The sources a "yes" comes from. */
export const YES_SOURCES = ['signin', 'portal', 'desk_qr', 'mailchimp'] as const satisfies readonly ConsentSource[]

export interface ConsentCounts {
  /** "Yes" answers recorded, by source: all of them and those of the last 7 days. One person may have several. */
  yes: Record<(typeof YES_SOURCES)[number], { total: number; days7: number }>
  /** "No" answers recorded, all sources. */
  no: number
}

async function countRows(what: string, query: unknown): Promise<number> {
  const { count, error } = await (query as PromiseLike<{ count: number | null; error: DbError | null }>)
  if (error) fail(error, what)
  return count ?? 0
}

export async function readConsentCounts(db: SupabaseClient, now: Date): Promise<ConsentCounts> {
  const since7 = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const yesRows = (source: string) =>
    db.from('email_consents').select('id', { count: 'exact', head: true }).eq('status', 'yes').eq('source', source)
  const [no, ...perSource] = await Promise.all([
    countRows('consent', db.from('email_consents').select('id', { count: 'exact', head: true }).eq('status', 'no')),
    ...YES_SOURCES.flatMap((s) => [countRows('consent', yesRows(s)), countRows('consent', yesRows(s).gte('at', since7))]),
  ])
  const yes = Object.fromEntries(
    YES_SOURCES.map((s, i) => [s, { total: perSource[2 * i], days7: perSource[2 * i + 1] }])
  ) as ConsentCounts['yes']
  return { yes, no }
}

/** The campaign codes (Arrocha) with their uses and visits, and the Mailchimp sign-ups of the last 7 and 30 days. */
export async function readArrocha(
  db: SupabaseClient,
  now: Date
): Promise<{ campaigns: CampaignResult[]; mailchimpSignups: { days7: number; days30: number } }> {
  const offers = await readAll<CampaignOffer>('campaign codes', (f, t) =>
    db
      .from('email_offers')
      .select('code, offer_name, valid_until, active, weekdays, promotion_id, created_at')
      .eq('kind', 'campaign')
      .order('code')
      .range(f, t)
  )
  const uses: Array<{ code: string; client_id: string; used_at: string | null }> = []
  for (const part of chunks(offers.map((o) => o.code), IN_CHUNK)) {
    uses.push(
      ...(await readAll<{ code: string; client_id: string; used_at: string | null }>('campaign uses', (f, t) =>
        db.from('email_offer_uses').select('code, client_id, used_at').in('code', part).order('code').order('client_id').range(f, t)
      ))
    )
  }
  const firstUse = uses.reduce<string | null>((min, u) => (u.used_at && (!min || u.used_at < min) ? u.used_at : min), null)
  const completedVisits = firstUse ? await readCompletedVisits(db, uses.map((u) => u.client_id), panamaDate(firstUse)) : []

  const signups = (days: number) =>
    countRows(
      'sign-ups',
      db
        .from('email_consents')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'yes')
        .eq('source', 'mailchimp')
        .gte('at', new Date(now.getTime() - days * 86_400_000).toISOString())
    )
  const [days7, days30] = await Promise.all([signups(7), signups(30)])
  return { campaigns: campaignResults({ offers, uses, completedVisits }), mailchimpSignups: { days7, days30 } }
}
