import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isEmailConfigured } from '@/lib/email/resend'
import { addDays, panamaToday } from '@/lib/bookingPanel/dates'
import {
  applyLimits,
  CATCHUP_DAILY_CAP,
  isHoldout,
  secondVisitStep,
  visitDates,
  winbackMark,
  type Candidate,
  type RecentSend,
  type VisitRow,
} from '@/lib/mailer/audience'
import { latestConsent, normalizeEmail } from '@/lib/mailer/consent'
import { isNotMigrated, readSettingsIfMigrated } from '@/lib/mailer/migrated'
import { newPersonalCode } from '@/lib/mailer/offers'
import { isPlaceholderEmail } from '@/lib/mailer/placeholders'
import { MAILER_FLOWS, type MailerSettings } from '@/lib/mailer/settings'
import type { MailerFlow } from '@/lib/mailer/types'

export const maxDuration = 300

/** Rows asked for per read; every read goes on until a page comes back empty (the server's cap may be lower). */
const PAGE = 1000
/** Ids or addresses per `.in()` filter. */
const IN_CHUNK = 500
/** How far back appointments are read: past the win-back catch-up's 540 days. */
const VISIT_DAYS = 545
const VISIT_STATUSES = ['Completed', 'Arrived', 'Booked', 'Confirmed']
/** How far back sends are read for the limits (30 days, plus the 48 hours a queued row may wait). */
const RECENT_DAYS = 32
const CODE_TRIES = 5

type DbError = { code?: string | null; message: string }
type Page<T> = PromiseLike<{ data: T[] | null; error: DbError | null }>

interface ClientRow {
  id: string
  first_name: string | null
  email: string | null
  promo_email_ok: boolean | null
}
interface Due {
  clientId: string
  flow: MailerFlow
  step: number
  period: string
  /** Win-back only: the last completed visit, and whether only the catch-up makes the client due today. */
  lastVisit?: string
  catchUp?: boolean
}
type Planned = Candidate & Pick<Due, 'lastVisit' | 'catchUp'>
type FlowResult = 'off' | 'no offer set' | { queued: number; holdout: number; skipped: number; waiting?: number }

/** The mailer's tables or columns are not in the database yet. */
class NotMigrated extends Error {}

// Any address in a message is written as [address]: the log names people by
// Mindbody client id only.
const noAddress = (s: string) => s.replace(/\S+@\S+/g, '[address]')

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

function fail(error: DbError, what: string): never {
  if (isNotMigrated(error)) throw new NotMigrated(what)
  throw new Error(`${what}: ${error.message}`)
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

const keyOf = (r: { client_id?: unknown; clientId?: unknown; flow: unknown; step: unknown; period: unknown }) =>
  `${String(r.client_id ?? r.clientId)}|${String(r.flow)}|${Number(r.step)}|${String(r.period)}`

async function readClients(db: SupabaseClient, ids: string[]): Promise<Map<string, ClientRow>> {
  const out = new Map<string, ClientRow>()
  for (const part of chunks([...new Set(ids)], IN_CHUNK)) {
    const rows = await readAll<ClientRow>('clients', (from, to) =>
      db.from('mb_clients').select('id, first_name, email, promo_email_ok').in('id', part).order('id').range(from, to)
    )
    for (const c of rows) out.set(String(c.id), c)
  }
  return out
}

/** Clients whose birthday (month and day) is today in Panama. */
async function birthdaysDue(db: SupabaseClient, today: string): Promise<{ due: Due[]; clients: ClientRow[] }> {
  const birthMd = Number(today.slice(5, 7)) * 100 + Number(today.slice(8, 10))
  const clients = await readAll<ClientRow>('birthdays', (from, to) =>
    db.from('mb_clients').select('id, first_name, email, promo_email_ok').eq('birth_md', birthMd).order('id').range(from, to)
  )
  const due = clients.map((c) => ({ clientId: String(c.id), flow: 'birthday' as const, step: 1, period: today.slice(0, 4) }))
  return { due, clients }
}

/**
 * Second visit: exactly one completed visit, 21–23 (step 1) or 28–30 (step 2)
 * days ago. Win-back: the last completed visit at a mark (60, 120, 180 days;
 * during the catch-up the highest mark passed, up to 540 days), period = that
 * visit's date so a later lapse is written to again. Neither with an
 * appointment ahead (later today included).
 */
async function visitsDue(
  db: SupabaseClient,
  today: string,
  flows: { secondVisit: boolean; winback: boolean; catchUp: boolean }
): Promise<Due[]> {
  const visits = await readAll<VisitRow & { id: number }>('appointments', (from, to) =>
    db
      .from('mb_appointments')
      .select('id, client_id, start_datetime, status')
      .gte('start_datetime', addDays(today, -VISIT_DAYS))
      .in('status', VISIT_STATUSES)
      .not('client_id', 'is', null)
      .order('id')
      .range(from, to)
  )
  const { first, last, future } = visitDates(
    visits.map((v) => ({ client_id: String(v.client_id), start_datetime: String(v.start_datetime), status: v.status })),
    today
  )
  // The planner runs at 9:20: an appointment booked for later today is ahead too.
  for (const v of visits) {
    if ((v.status === 'Booked' || v.status === 'Confirmed') && String(v.start_datetime).slice(0, 10) === today) {
      future.add(String(v.client_id))
    }
  }
  const due: Due[] = []
  for (const [clientId, lastVisit] of last) {
    if (future.has(clientId)) continue
    if (flows.secondVisit && first.get(clientId) === lastVisit) {
      const step = secondVisitStep(lastVisit, today)
      if (step) due.push({ clientId, flow: 'second_visit', step, period: '0' })
    }
    if (flows.winback) {
      const mark = winbackMark(lastVisit, today, flows.catchUp)
      if (mark) {
        due.push({ clientId, flow: 'winback', step: mark, period: lastVisit, lastVisit, catchUp: winbackMark(lastVisit, today, false) === null })
      }
    }
  }
  return due
}

/** The keys (client, flow, step, period) these clients already have a row for. */
async function plannedKeys(db: SupabaseClient, clientIds: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const part of chunks([...new Set(clientIds)], IN_CHUNK)) {
    const rows = await readAll<{ client_id: string; flow: string; step: number; period: string }>('planned', (from, to) =>
      db.from('email_sends').select('id, client_id, flow, step, period').in('client_id', part).order('id').range(from, to)
    )
    for (const r of rows) out.add(keyOf(r))
  }
  return out
}

/**
 * What the limits count as sent to these addresses in the last 30 days: sent
 * rows, rows the sender has claimed ('failed' with 'sending': possibly sent),
 * and rows still queued (a run earlier today: they go within minutes). Dated
 * by the send time, else the time they were due, as a Panama date.
 */
async function recentSends(db: SupabaseClient, emails: string[], today: string): Promise<RecentSend[]> {
  const out: RecentSend[] = []
  for (const part of chunks([...new Set(emails)], IN_CHUNK)) {
    const rows = await readAll<{ email: string; flow: MailerFlow; sent_at: string | null; scheduled_for: string }>(
      'recent sends',
      (from, to) =>
        db
          .from('email_sends')
          .select('id, email, flow, status, skip_reason, sent_at, scheduled_for')
          .in('email', part)
          .or('status.in.(sent,queued),and(status.eq.failed,skip_reason.eq.sending)')
          .gte('scheduled_for', `${addDays(today, -RECENT_DAYS)}T00:00:00.000Z`)
          .order('id')
          .range(from, to)
    )
    for (const r of rows) out.push({ email: r.email, flow: r.flow, sentOn: panamaToday(new Date(r.sent_at ?? r.scheduled_for)) })
  }
  return out
}

/** Win-back emails already queued today that only the catch-up made due: they count against today's cap. */
async function catchUpQueuedToday(db: SupabaseClient, today: string, slot: string): Promise<number> {
  const rows = await readAll<{ step: number; period: string }>('catch-up today', (from, to) =>
    db
      .from('email_sends')
      .select('id, step, period')
      .eq('flow', 'winback')
      .eq('scheduled_for', slot)
      .not('offer_code', 'is', null)
      .order('id')
      .range(from, to)
  )
  return rows.filter((r) => winbackMark(String(r.period), today, false) !== Number(r.step)).length
}

/** Inserts the offers, drawing new codes for a batch that hit a code already taken. */
async function insertOffers(db: SupabaseClient, offers: Array<Record<string, unknown>>, taken: Set<string>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const { error } = await db.from('email_offers').insert(offers)
    if (!error) return
    if ((error as DbError).code !== '23505' || attempt >= CODE_TRIES) fail(error as DbError, 'offers')
    for (const o of offers) o.code = drawCode(taken)
  }
}

function drawCode(taken: Set<string>): string {
  let code = newPersonalCode()
  while (taken.has(code)) code = newPersonalCode()
  taken.add(code)
  return code
}

async function writeSends(db: SupabaseClient, rows: Array<Record<string, unknown>>): Promise<void> {
  if (rows.length === 0) return
  const { error } = await db
    .from('email_sends')
    .upsert(rows, { onConflict: 'client_id,flow,step,period', ignoreDuplicates: true })
  if (error) fail(error, 'sends')
}

/**
 * GET /api/cron/mailer-plan — daily at 14:20 UTC (9:20 in Panama).
 *
 * Decides who is due which offer email today and queues it for the sender:
 * 1. Nothing without MAILER_SECRET or the email key (the sender could not
 *    send it), before the mailer's migration ('not migrated'), with every
 *    flow off, or while the owner's pause is on. A flow switched on with no
 *    offer named is not ready: nothing is planned for it.
 * 2. Who is due: birthdays today (mb_clients.birth_md); second visit and
 *    win-back from the appointments of the last 545 days. Each needs a usable
 *    address that is not a placeholder, Mindbody not saying no
 *    (promo_email_ok), and a latest answer of yes. A key (client, flow, step,
 *    period) already planned is left alone.
 * 3. The win-back catch-up (while today <= winbackCatchupUntil) queues at
 *    most 150 emails a day, most recent visits first; the rest wait for a
 *    later day, with no row written.
 * 4. The limits (1 email per address in 3 days, 4 in 30, one flow per
 *    address per day; a birthday is never dropped by the 3- or 30-day
 *    limit). Each kept client in the comparison group gets a
 *    'holdout' row; each other one a personal offer code (written first) and
 *    a 'queued' row due today at 9:00 Panama. A client the limits skip gets a
 *    'skipped' row with the reason.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!process.env.MAILER_SECRET || !isEmailConfigured()) {
    return NextResponse.json({ skipped: 'not configured' })
  }

  const now = new Date()
  const today = panamaToday(now)
  // 9:00 in Panama (UTC-5 all year).
  const slot = `${today}T14:00:00.000Z`
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  try {
    const read = await readSettingsIfMigrated(db)
    if (read === 'not migrated') return NextResponse.json({ skipped: 'not migrated' })
    const settings: MailerSettings = read
    if (!MAILER_FLOWS.some((f) => settings.flows[f].enabled)) return NextResponse.json({ skipped: 'all flows off' })
    if (settings.global.paused) return NextResponse.json({ skipped: 'paused' })

    const flows = {} as Record<MailerFlow, FlowResult>
    for (const f of MAILER_FLOWS) {
      const s = settings.flows[f]
      flows[f] = !s.enabled ? 'off' : !s.offer.offerName.trim() ? 'no offer set' : { queued: 0, holdout: 0, skipped: 0 }
    }
    const ready = (f: MailerFlow) => typeof flows[f] === 'object'
    const until = settings.global.winbackCatchupUntil
    const catchUp = ready('winback') && !!until && today <= until

    // 2. Who is due, with their client rows.
    const due: Due[] = []
    const clients = new Map<string, ClientRow>()
    if (ready('birthday')) {
      const b = await birthdaysDue(db, today)
      due.push(...b.due)
      for (const c of b.clients) clients.set(String(c.id), c)
    }
    if (ready('second_visit') || ready('winback')) {
      const v = await visitsDue(db, today, { secondVisit: ready('second_visit'), winback: ready('winback'), catchUp })
      due.push(...v)
      const missing = v.map((d) => d.clientId).filter((id) => !clients.has(id))
      for (const [id, c] of await readClients(db, missing)) clients.set(id, c)
    }

    let candidates: Planned[] = []
    for (const d of due) {
      const c = clients.get(d.clientId)
      const email = normalizeEmail(c?.email)
      if (!c || !email || isPlaceholderEmail(email) || c.promo_email_ok === false) continue
      candidates.push({ ...d, email, firstName: (c.first_name ?? '').trim() })
    }
    const consent = await latestConsent(db, candidates.map((c) => c.email))
    candidates = candidates.filter((c) => consent.get(c.email) === 'yes')
    const planned = await plannedKeys(db, candidates.map((c) => c.clientId))
    candidates = candidates.filter((c) => !planned.has(keyOf(c)))

    // 3. The catch-up's daily cap: counted in emails (the comparison group costs none).
    let waiting = 0
    if (catchUp) {
      let room = CATCHUP_DAILY_CAP - (await catchUpQueuedToday(db, today, slot))
      const kept = new Set<Planned>()
      const inLine = candidates
        .filter((c) => c.catchUp)
        .sort((a, b) => (b.lastVisit ?? '').localeCompare(a.lastVisit ?? '') || Number(a.clientId) - Number(b.clientId))
      for (const c of inLine) {
        if (room <= 0) break
        kept.add(c)
        if (!isHoldout(c.clientId, c.flow)) room--
      }
      waiting = inLine.length - kept.size
      candidates = candidates.filter((c) => !c.catchUp || kept.has(c))
    }

    // 4. The limits, the comparison group, the offers and the rows.
    const recent = await recentSends(db, candidates.map((c) => c.email), today)
    const limited = applyLimits(candidates, recent, today)
    // A birthday comes once a year and wins every clash (spec §7): the 3- and
    // 30-day limits never drop it. It still holds its address, so another
    // flow for that address today stays same_day; only a second client record
    // on the same address (duplicate_email) drops a birthday.
    const send = [...limited.send]
    const skipped: typeof limited.skipped = []
    for (const s of limited.skipped) {
      if (s.candidate.flow === 'birthday' && (s.reason === 'limit_3d' || s.reason === 'limit_30d')) send.push(s.candidate)
      else skipped.push(s)
    }
    const row = (c: Candidate, over: Record<string, unknown>) => ({
      email: c.email,
      client_id: c.clientId,
      flow: c.flow,
      step: c.step,
      period: c.period,
      offer_code: null,
      holdout: false,
      scheduled_for: slot,
      ...over,
    })
    const count = (flow: MailerFlow, what: 'queued' | 'holdout' | 'skipped') => {
      const r = flows[flow]
      if (typeof r === 'object') r[what]++
    }

    const queued: Candidate[] = []
    const others: Array<Record<string, unknown>> = []
    for (const c of send) {
      if (isHoldout(c.clientId, c.flow)) {
        others.push(row(c, { status: 'holdout', holdout: true }))
        count(c.flow, 'holdout')
      } else {
        queued.push(c)
      }
    }
    for (const { candidate, reason } of skipped) {
      others.push(row(candidate, { status: 'skipped', skip_reason: reason }))
      count(candidate.flow, 'skipped')
    }

    // Each offer is written before the email that carries its code.
    const taken = new Set<string>()
    for (const part of chunks(queued, IN_CHUNK)) {
      const offers = part.map((c) => {
        const o = settings.flows[c.flow].offer
        return {
          code: drawCode(taken),
          kind: 'personal',
          flow: c.flow,
          offer_name: o.offerName.trim(),
          weekdays: o.weekdays,
          valid_until: addDays(today, o.validDays),
          first_visit_only: false,
          client_id: c.clientId,
          active: true,
        }
      })
      await insertOffers(db, offers, taken)
      await writeSends(db, part.map((c, i) => row(c, { status: 'queued', offer_code: offers[i].code })))
      for (const c of part) count(c.flow, 'queued')
    }
    for (const part of chunks(others, IN_CHUNK)) await writeSends(db, part)

    if (typeof flows.winback === 'object' && catchUp) flows.winback.waiting = waiting
    const summary = MAILER_FLOWS.map((f) => {
      const r = flows[f]
      return typeof r === 'object' ? `${f} ${r.queued} queued, ${r.holdout} holdout, ${r.skipped} skipped` : `${f} ${r}`
    }).join('; ')
    console.info(`[mailer] planner ${today}: ${summary}${catchUp ? `; ${waiting} catch-up waiting` : ''}`)
    return NextResponse.json({ today, flows })
  } catch (e) {
    if (e instanceof NotMigrated) return NextResponse.json({ skipped: 'not migrated' })
    console.error(`[mailer] planner failed: ${noAddress(e instanceof Error ? e.message : String(e))}`)
    return NextResponse.json({ error: 'planner failed' }, { status: 500 })
  }
}
