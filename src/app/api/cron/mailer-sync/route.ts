import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { updateClient } from '@/lib/booking/mindbody'
import { latestConsentRows, normalizeEmail } from '@/lib/mailer/consent'
import {
  changedMembers,
  getMember,
  isNotMember,
  mailchimpConfig,
  MailchimpError,
  setTags,
  unsubscribeMember,
  upsertMember,
  type ChangedMember,
  type MailchimpConfig,
  type MailchimpMember,
} from '@/lib/mailer/mailchimp'
import { isNotMigrated, readSettingsIfMigrated } from '@/lib/mailer/migrated'
import { isPlaceholderEmail } from '@/lib/mailer/placeholders'
import { writeGlobal } from '@/lib/mailer/settings'
import type { ConsentStatus } from '@/lib/mailer/types'

export const maxDuration = 300

/** Rows asked for per read; every read goes on until a page comes back empty (the server's cap may be lower). */
const PAGE = 1000
/** Ids, codes or addresses per `.in()` filter. */
const IN_CHUNK = 500
/** Addresses per mb_clients lookup: each is an `ilike` in the query string. */
const MATCH_CHUNK = 50
const DAY_MS = 86_400_000
const FIRST_RUN_DAYS = 30
/**
 * The booked / cliente reads start this many days before the cursor: the
 * client copy (lifecycle, 9:00 Panama) and the appointment copy (sync-kpis)
 * reach the database hours after the booking, and their times are Mindbody's
 * local clock. A tag already there is not asked for again.
 */
const TAG_LOOKBACK_DAYS = 2
/** Mailchimp calls at a time (Mailchimp allows 10 connections per account). */
const PARALLEL = 5
/** An address on more client records than this is a shared or placeholder one: Mindbody is left alone. */
const MAX_RECORDS_PER_ADDRESS = 10
/** Client ids named in the log line about such an address. */
const LOGGED_IDS = 10
const VISITED = ['Completed', 'Arrived']

type DbError = { code?: string | null; message: string }
type Page<T> = PromiseLike<{ data: T[] | null; error: DbError | null }>

interface ClientRow {
  id: string
  email: string | null
  first_name: string | null
}
interface AnswerRow {
  email: string
  status: ConsentStatus
  source: string
  at: string
}

/** The mailer's tables or columns are not in the database yet. */
class NotMigrated extends Error {}

// Any address in a message is written as [address]: the log names people by
// Mindbody client id only.
const noAddress = (s: string) => s.replace(/\S+@\S+/g, '[address]')
const messageOf = (e: unknown) => noAddress(e instanceof Error ? e.message : String(e))

const unique = <T>(list: T[]): T[] => [...new Set(list)]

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

/**
 * Runs `work` on every item, `limit` at a time. A failing item does not stop
 * the others (one address that keeps failing must not hold back every later
 * one, night after night); the first failure is thrown once all are done.
 */
async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const failures: unknown[] = []
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]
      try {
        await work(item)
      } catch (error) {
        failures.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  if (failures.length > 0) throw failures[0]
}

/** A usable address that is not a desk placeholder, or null. */
function usable(raw: string | null | undefined): string | null {
  const email = normalizeEmail(raw)
  return email && !isPlaceholderEmail(email) ? email : null
}

/** Before the migration nothing is read from Mailchimp and nothing is written. */
async function checkTables(db: SupabaseClient): Promise<void> {
  const tables: Array<[string, string]> = [
    ['email_consents', 'id, email, status, source, at'],
    ['email_offers', 'code, kind'],
    ['email_offer_uses', 'code, client_id, used_at'],
    ['mb_clients', 'id, email, first_name, creation_date, promo_email_ok'],
    ['mb_appointments', 'id, client_id, status, start_datetime'],
  ]
  for (const [table, columns] of tables) {
    const { error } = await db.from(table).select(columns).limit(1)
    if (error) fail(error, `${table} check`)
  }
}

async function insertAnswers(db: SupabaseClient, emails: string[], status: ConsentStatus): Promise<void> {
  const rows = emails.map((email) => ({ email, client_id: null, status, source: 'mailchimp', wording: null }))
  for (const part of chunks(rows, IN_CHUNK)) {
    const { error } = await db.from('email_consents').insert(part)
    if (error) fail(error, 'answers')
  }
}

/** The site's answers of one kind given since `since` (every source). */
function answersSince(db: SupabaseClient, since: string, status: ConsentStatus): Promise<AnswerRow[]> {
  return readAll<AnswerRow>(`"${status}" answers`, (from, to) =>
    db
      .from('email_consents')
      .select('id, email, status, source, at')
      .eq('status', status)
      .gte('at', since)
      .order('id')
      .range(from, to)
  )
}

/**
 * The client records of each address. Stored addresses are Mindbody's, as
 * typed (any case, maybe spaces): each is read with a loose `ilike` and kept
 * only when it normalizes to the address asked for. Characters that are not
 * plain address characters become `_` (any one character) so none can break
 * the filter.
 */
async function clientsByAddress(db: SupabaseClient, addresses: string[]): Promise<Map<string, ClientRow[]>> {
  const wanted = new Set(addresses)
  const out = new Map<string, ClientRow[]>()
  for (const part of chunks([...wanted], MATCH_CHUNK)) {
    const filter = part.map((a) => `email.ilike.%${a.replace(/[^a-z0-9@._+-]/g, '_')}%`).join(',')
    const rows = await readAll<ClientRow>('clients by address', (from, to) =>
      db.from('mb_clients').select('id, email, first_name').or(filter).order('id').range(from, to)
    )
    for (const r of rows) {
      const key = normalizeEmail(r.email)
      if (!key || !wanted.has(key)) continue
      const list = out.get(key) ?? []
      if (!list.some((c) => c.id === String(r.id))) list.push({ ...r, id: String(r.id) })
      out.set(key, list)
    }
  }
  return out
}

async function clientsById(db: SupabaseClient, ids: string[]): Promise<Map<string, ClientRow>> {
  const out = new Map<string, ClientRow>()
  for (const part of chunks(unique(ids), IN_CHUNK)) {
    const rows = await readAll<ClientRow>('clients', (from, to) =>
      db.from('mb_clients').select('id, email, first_name').in('id', part).order('id').range(from, to)
    )
    for (const r of rows) out.set(String(r.id), r)
  }
  return out
}

/** Which of these codes are shared campaign codes (the Arrocha one), not personal ones. */
async function campaignCodes(db: SupabaseClient, codes: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const part of chunks(unique(codes), IN_CHUNK)) {
    const rows = await readAll<{ code: string }>('campaign codes', (from, to) =>
      db.from('email_offers').select('code').in('code', part).eq('kind', 'campaign').order('code').range(from, to)
    )
    for (const r of rows) out.add(String(r.code))
  }
  return out
}

/**
 * The addresses (of these) that came to Mimosa through Mailchimp and still
 * say yes: a yes from Mailchimp on record, and a latest answer of yes.
 */
async function cameFromMailchimp(db: SupabaseClient, addresses: string[]): Promise<Set<string>> {
  const latest = await latestConsentRows(db, addresses)
  const yesNow = unique(addresses).filter((a) => latest.get(a)?.status === 'yes')
  const out = new Set<string>()
  for (const part of chunks(yesNow, IN_CHUNK)) {
    const rows = await readAll<{ email: string }>('Mailchimp sign-ups', (from, to) =>
      db
        .from('email_consents')
        .select('id, email')
        .in('email', part)
        .eq('source', 'mailchimp')
        .eq('status', 'yes')
        .order('id')
        .range(from, to)
    )
    for (const r of rows) {
      const a = normalizeEmail(r.email)
      if (a) out.add(a)
    }
  }
  return out
}

const hasTag = (m: MailchimpMember, tag: string) => m.tags.some((t) => t.toLowerCase() === tag)

/**
 * A write to one member that Mailchimp refuses for good (400: an address it
 * calls fake, one in its compliance state…) is counted and logged, and the
 * night goes on: asking again every night would never get further. False
 * when refused, or when the member has gone (404).
 */
async function memberWrite(what: string, write: () => Promise<void>, counts: { refused: number }): Promise<boolean> {
  try {
    await write()
    return true
  } catch (e) {
    if (isNotMember(e)) return false
    if (!(e instanceof MailchimpError) || e.status !== 400) throw e
    counts.refused++
    console.warn(`[mailer] Mailchimp sync: Mailchimp refused a ${what}: ${messageOf(e)}`)
    return false
  }
}

/** Mindbody's status when it refuses this one client for good (a 4xx other than auth, timeout or rate limit), else null. */
function mindbodyRefusal(e: unknown): number | null {
  const m = /Mindbody API error: (\d{3})/.exec(e instanceof Error ? e.message : '')
  const status = m ? Number(m[1]) : null
  return status !== null && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status) ? status : null
}

// ---------- 1. Mailchimp unsubscribes and cleaned addresses → the site's "no" ----------

async function mailchimpNos(db: SupabaseClient, c: MailchimpConfig, since: string) {
  const members = [
    ...(await changedMembers(c, { sinceIso: since, status: 'unsubscribed' })),
    ...(await changedMembers(c, { sinceIso: since, status: 'cleaned' })),
  ]
  const addresses = unique(members.map((m) => normalizeEmail(m.email)).filter((a): a is string => a !== null))
  const latest = await latestConsentRows(db, addresses)
  // Only a change: an address whose latest answer is already "no" gets no row.
  const record = addresses.filter((a) => latest.get(a)?.status !== 'no')
  await insertAnswers(db, record, 'no')
  return { seen: addresses.length, recorded: record.length }
}

// ---------- 2. Mailchimp subscribers → the site's "yes" ----------

/**
 * An address with no answer on the site becomes a "yes". A "no" on the site
 * is overturned only by the person signing up again through Mailchimp's own
 * form (Mailchimp recorded their IP) at a known opt-in time after that "no":
 * never by an import or a hand-add, and never by `last_changed`, which moves
 * with any tag or name. A "no" that stands is answered by unsubscribing the
 * member (step 4): Mailchimp may not have had the address when the "no" was
 * given. Answers the counts and the addresses whose "no" stands.
 */
async function mailchimpYeses(db: SupabaseClient, c: MailchimpConfig, since: string) {
  const members = new Map<string, ChangedMember>()
  for (const m of await changedMembers(c, { sinceIso: since, status: 'subscribed' })) {
    const a = usable(m.email)
    if (a) members.set(a, m)
  }
  const latest = await latestConsentRows(db, [...members.keys()])
  const record: string[] = []
  const keptNo: string[] = []
  for (const [a, m] of members) {
    const l = latest.get(a)
    // Already yes (our own push coming back, or an earlier night): no row.
    if (l?.status === 'yes') continue
    if (l?.status === 'no') {
      const optedIn = Date.parse(m.optedInAt ?? '')
      const noAt = Date.parse(l.at)
      if (!(m.formSignUp && optedIn > noAt)) {
        keptNo.push(a)
        continue
      }
    }
    record.push(a)
  }
  await insertAnswers(db, record, 'yes')
  return { counts: { seen: members.size, recorded: record.length, keptNo: keptNo.length }, keptNo }
}

// ---------- 3. The site's "yes" → the Mailchimp audience ----------

async function siteYeses(db: SupabaseClient, c: MailchimpConfig, since: string) {
  const counts = { added: 0, updated: 0, unchanged: 0, notSubscribed: 0, refused: 0 }
  const answers = (await answersSince(db, since, 'yes')).filter((r) => r.source !== 'mailchimp')
  const addresses = unique(answers.map((r) => usable(r.email)).filter((a): a is string => a !== null))
  const latest = await latestConsentRows(db, addresses)
  const wanted = addresses.filter((a) => latest.get(a)?.status === 'yes')
  const clients = await clientsByAddress(db, wanted)

  await eachLimited(wanted, PARALLEL, async (a) => {
    const records = clients.get(a) ?? []
    const firstName = records.map((r) => (r.first_name ?? '').trim()).find(Boolean) ?? null
    const tags = records.length > 0 ? ['cliente'] : []
    const member = await getMember(c, a)
    if (!member) {
      if (await memberWrite('new member', () => upsertMember(c, { email: a, firstName, tags }), counts)) counts.added++
      return
    }
    // Unsubscribed, cleaned, pending or archived in Mailchimp: their status is
    // theirs, and touching the record would read back as a fresh change.
    if (member.status !== 'subscribed') {
      counts.notSubscribed++
      return
    }
    // The member's own first name is kept; one is added only where there is none.
    const addName = !!firstName && !member.firstName
    const missing = tags.filter((t) => !hasTag(member, t))
    if (!addName && missing.length === 0) {
      counts.unchanged++
      return
    }
    const done = await memberWrite(
      'member update',
      async () => {
        if (addName) await upsertMember(c, { email: a, firstName, tags: [] })
        if (missing.length > 0) await setTags(c, a, missing.map((name) => ({ name, status: 'active' as const })))
      },
      counts
    )
    if (done) counts.updated++
  })
  return { seen: wanted.length, ...counts }
}

// ---------- 4. The site's "no" → Mailchimp and Mindbody ----------

async function siteNos(db: SupabaseClient, c: MailchimpConfig, since: string, mailchimpStillSubscribed: string[]) {
  const counts = { seen: 0, unsubscribed: 0, mindbodyClients: 0, mindbodyRefused: 0, tooManyRecords: 0, refused: 0 }
  // Every "no" since the cursor, Mailchimp's included (written by step 1):
  // Mailchimp is told every "no" it did not give; Mindbody every "no" it did
  // not give. Members Mailchimp has as subscribed against a standing "no"
  // (step 2) are unsubscribed too; Mindbody had that "no" on its own night.
  const sends = new Map<string, { toMailchimp: boolean; toMindbody: boolean }>()
  for (const a of mailchimpStillSubscribed) sends.set(a, { toMailchimp: true, toMindbody: false })
  for (const r of await answersSince(db, since, 'no')) {
    const a = normalizeEmail(r.email)
    if (!a) continue
    const s = sends.get(a) ?? { toMailchimp: false, toMindbody: false }
    if (r.source !== 'mailchimp') s.toMailchimp = true
    if (r.source !== 'mindbody_no') s.toMindbody = true
    sends.set(a, s)
  }
  // A "no" since followed by a "yes" is no longer the answer.
  const latest = await latestConsentRows(db, [...sends.keys()])
  const still = [...sends].filter(([a]) => latest.get(a)?.status === 'no')
  counts.seen = still.length
  // A placeholder address is shared by hundreds of records: never written to Mindbody.
  const clients = await clientsByAddress(
    db,
    still.filter(([a, s]) => s.toMindbody && !isPlaceholderEmail(a)).map(([a]) => a)
  )

  await eachLimited(still, PARALLEL, async ([a, s]) => {
    if (s.toMailchimp && (await memberWrite('unsubscribe', () => unsubscribeMember(c, a), counts))) counts.unsubscribed++
    if (!s.toMindbody) return
    const records = clients.get(a) ?? []
    if (records.length > MAX_RECORDS_PER_ADDRESS) {
      counts.tooManyRecords++
      const ids = records.slice(0, LOGGED_IDS).map((r) => r.id).join(', ')
      console.warn(
        `[mailer] Mailchimp sync: a "no" for an address on ${records.length} client records was not written to Mindbody ` +
          `(clients ${ids}${records.length > LOGGED_IDS ? ', …' : ''})`
      )
      return
    }
    // Every record of the address is tried; the first failure is thrown after.
    let failure: { error: unknown } | null = null
    for (const client of records) {
      try {
        await updateClient({ Id: client.id, SendPromotionalEmails: false })
      } catch (e) {
        const status = mindbodyRefusal(e)
        if (status === null) {
          failure ??= { error: e }
          continue
        }
        counts.mindbodyRefused++
        console.warn(`[mailer] Mailchimp sync: Mindbody refused the "no" for client ${client.id} (${status})`)
        continue
      }
      // Our own write: the client copy must not read it as the desk unticking the box.
      const { error } = await db.from('mb_clients').update({ promo_email_ok: false }).eq('id', client.id)
      if (error) fail(error, `client ${client.id} flag`)
      counts.mindbodyClients++
    }
    if (failure) throw failure.error
  })
  return counts
}

// ---------- 5. Bookings → the tags "booked" and "cliente" ----------

async function bookingTags(db: SupabaseClient, c: MailchimpConfig, since: string) {
  const counts = { booked: 0, cliente: 0, notSubscribed: 0, refused: 0 }
  const fromIso = new Date(Date.parse(since) - TAG_LOOKBACK_DAYS * DAY_MS).toISOString()
  // mb_clients.creation_date and mb_appointments.start_datetime: Mindbody's clock, no zone.
  const fromLocal = fromIso.slice(0, 19)

  // Campaign codes used since.
  const uses = await readAll<{ code: string; client_id: string }>('offer uses', (from, to) =>
    db.from('email_offer_uses').select('code, client_id').gte('used_at', fromIso).order('code').order('client_id').range(from, to)
  )
  const campaign = await campaignCodes(db, uses.map((u) => String(u.code)))
  const codeIds = unique(uses.filter((u) => campaign.has(String(u.code))).map((u) => String(u.client_id)))

  // Clients created since.
  const created = await readAll<ClientRow>('new clients', (from, to) =>
    db.from('mb_clients').select('id, email, first_name').gte('creation_date', fromLocal).order('id').range(from, to)
  )

  // Visits completed since, and which of those clients ever used a campaign code.
  const visits = await readAll<{ client_id: string }>('visits', (from, to) =>
    db
      .from('mb_appointments')
      .select('id, client_id')
      .in('status', VISITED)
      .gte('start_datetime', fromLocal)
      .not('client_id', 'is', null)
      .order('id')
      .range(from, to)
  )
  const visitorIds = unique(visits.map((v) => String(v.client_id)))
  const visitorUses: Array<{ code: string; client_id: string }> = []
  for (const part of chunks(visitorIds, IN_CHUNK)) {
    visitorUses.push(
      ...(await readAll<{ code: string; client_id: string }>('visitor offer uses', (from, to) =>
        db.from('email_offer_uses').select('code, client_id').in('client_id', part).order('code').order('client_id').range(from, to)
      ))
    )
  }
  const visitorCampaign = await campaignCodes(db, visitorUses.map((u) => String(u.code)))
  const codeVisitors = new Set(visitorUses.filter((u) => visitorCampaign.has(String(u.code))).map((u) => String(u.client_id)))

  const byId = await clientsById(db, [...codeIds, ...visitorIds])
  for (const r of created) byId.set(String(r.id), r)
  const addressOf = (id: string) => usable(byId.get(id)?.email)
  const fromMailchimp = await cameFromMailchimp(
    db,
    [...created.map((r) => usable(r.email)), ...visitorIds.map(addressOf)].filter((a): a is string => a !== null)
  )

  const wanted = new Map<string, Set<string>>()
  const want = (a: string | null, ...tags: string[]) => {
    if (!a) return
    const set = wanted.get(a) ?? new Set<string>()
    for (const t of tags) set.add(t)
    wanted.set(a, set)
  }
  for (const id of codeIds) want(addressOf(id), 'booked')
  for (const r of created) {
    const a = usable(r.email)
    if (a && fromMailchimp.has(a)) want(a, 'booked')
  }
  for (const id of visitorIds) {
    const a = addressOf(id)
    if (a && (fromMailchimp.has(a) || codeVisitors.has(id))) want(a, 'booked', 'cliente')
  }

  await eachLimited([...wanted], PARALLEL, async ([a, tags]) => {
    const member = await getMember(c, a)
    // Not in the audience (a 404), or not subscribed there: nothing to stop or mark.
    if (!member || member.status !== 'subscribed') {
      counts.notSubscribed++
      return
    }
    const missing = [...tags].filter((t) => !hasTag(member, t))
    if (missing.length === 0) return
    const done = await memberWrite('tag', () => setTags(c, a, missing.map((name) => ({ name, status: 'active' as const }))), counts)
    if (!done) return
    if (missing.includes('booked')) counts.booked++
    if (missing.includes('cliente')) counts.cliente++
  })
  return counts
}

const summary = (steps: Record<string, Record<string, number>>) =>
  Object.entries(steps)
    .map(([name, r]) => `${name} ${Object.entries(r).map(([k, v]) => `${k} ${v}`).join(', ')}`)
    .join('; ')

/**
 * GET /api/cron/mailer-sync — daily at 07:00 UTC (2:00 in Panama).
 *
 * Keeps the site's consent log and the owner's Mailchimp audience in step,
 * and writes a "no" back to Mindbody:
 * 1. Mailchimp's unsubscribed and cleaned members changed since the cursor →
 *    a "no" (source mailchimp), unless the address's latest answer is already "no".
 * 2. Mailchimp's subscribed members changed since the cursor → a "yes"
 *    (source mailchimp) for an address with no answer on the site. A "no"
 *    on the site is overturned only by a sign-up through Mailchimp's form
 *    (its IP recorded) at an opt-in time after the "no"; otherwise the "no"
 *    stands and the member is unsubscribed in step 4.
 * 3. The site's "yes" answers since the cursor (not Mailchimp's) that are
 *    still the latest → the address added to Mailchimp as subscribed (first
 *    name and email only), tagged cliente when it is on a client record. A
 *    member Mailchimp has as unsubscribed, cleaned, pending or archived is
 *    left alone.
 * 4. Every "no" since the cursor that is still the latest → unsubscribed in
 *    Mailchimp (unless it came from Mailchimp), and SendPromotionalEmails
 *    false in Mindbody on every client record with the address (unless it
 *    came from Mindbody), then mb_clients.promo_email_ok false. An address
 *    on more than 10 records is left alone in Mindbody, counted
 *    (tooManyRecords) and logged by client id. One failing address does not
 *    hold back the others.
 * 5. Campaign code uses and new clients from Mailchimp → tag booked (ends the
 *    welcome series); a completed visit by such a client → booked and cliente.
 * 6. The cursor moves to the run's start only when every step succeeded; a
 *    failed step keeps it and answers 500 naming the step (the steps repeat
 *    safely). The first run reads the last 30 days.
 *
 * Inert (200, 'not configured') without MAILCHIMP_API_KEY / MAILCHIMP_LIST_ID,
 * and (200, 'not migrated') before the mailer's migration. Every Mailchimp
 * and Mindbody call in the tests is mocked. The log names clients by id only.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const c = mailchimpConfig()
  if (!c) return NextResponse.json({ skipped: 'not configured' })

  const started = new Date()
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  try {
    const read = await readSettingsIfMigrated(db)
    if (read === 'not migrated') return NextResponse.json({ skipped: 'not migrated' })
    await checkTables(db)
    const since = read.global.mailchimpSyncedAt ?? new Date(started.getTime() - FIRST_RUN_DAYS * DAY_MS).toISOString()

    const steps: Record<string, Record<string, number>> = {}
    const failed: string[] = []
    const step = async (name: string, work: () => Promise<Record<string, number>>) => {
      try {
        steps[name] = await work()
      } catch (e) {
        if (e instanceof NotMigrated) throw e
        failed.push(name)
        console.error(`[mailer] Mailchimp sync: step ${name} failed: ${messageOf(e)}`)
      }
    }
    await step('mailchimp-no', () => mailchimpNos(db, c, since))
    let stillSubscribed: string[] = []
    await step('mailchimp-yes', async () => {
      const r = await mailchimpYeses(db, c, since)
      stillSubscribed = r.keptNo
      return r.counts
    })
    await step('site-yes', () => siteYeses(db, c, since))
    await step('site-no', () => siteNos(db, c, since, stillSubscribed))
    await step('tags', () => bookingTags(db, c, since))
    if (failed.length === 0) {
      await step('cursor', async () => {
        await writeGlobal(db, { mailchimpSyncedAt: started.toISOString() })
        return {}
      })
    }

    const kept = failed.length > 0 ? `; failed: ${failed.join(', ')} (cursor kept)` : ''
    console.info(`[mailer] Mailchimp sync since ${since}: ${summary(steps)}${kept}`)
    if (failed.length > 0) return NextResponse.json({ error: 'sync failed', failed, since, steps }, { status: 500 })
    return NextResponse.json({ since, syncedTo: started.toISOString(), steps })
  } catch (e) {
    if (e instanceof NotMigrated) return NextResponse.json({ skipped: 'not migrated' })
    console.error(`[mailer] Mailchimp sync failed: ${messageOf(e)}`)
    return NextResponse.json({ error: 'sync failed' }, { status: 500 })
  }
}
