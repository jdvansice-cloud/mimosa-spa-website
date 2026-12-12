import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getClients, getClientVisits, type MindbodyClientSummary } from '@/lib/booking/mindbody'
import { sendWelcome, sendFirstVisitThanks, sendBirthday, isWatiConfigured } from '@/lib/booking/wati'
import { sendEmail, isEmailConfigured } from '@/lib/email/resend'
import { welcomeEmail, firstVisitEmail, birthdayEmail, REVIEW_URLS } from '@/lib/email/templates/lifecycle'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'
import { isHoldout } from '@/lib/mailer/audience'
import { latestConsent, normalizeEmail, recordConsent } from '@/lib/mailer/consent'
import { readSettingsIfMigrated } from '@/lib/mailer/migrated'
import { MailerNotMigrated } from '@/lib/mailer/readAll'
import { isFillerBirthDate, isPlaceholderEmail } from '@/lib/mailer/placeholders'
import type { MailerSettings } from '@/lib/mailer/settings'
import type { ConsentStatus } from '@/lib/mailer/types'
import { unsubscribeHeaders, unsubscribeUrl } from '@/lib/mailer/unsubscribeToken'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'

// Mindbody stores phones loosely; WATI wants country code + number, no '+'.
function normalizePhoneForWati(phone: string | null | undefined): string | null {
  const digits = (phone || '').replace(/\D/g, '')
  if (digits.length === 8) return `507${digits}`
  if (digits.length >= 10) return digits
  return null
}

const WELCOME_CAP = 30
const BIRTHDAY_CAP = 50
const FIRST_VISIT_CAP = 20
const BACKFILL_PAGES_PER_RUN = 5
const PAGE = 200

interface LedgerChannels { wa: boolean; email: boolean }

interface BirthdayRow {
  id: string
  first_name: string | null
  email: string | null
  phone: string | null
  birth_date: string | null
  creation_date: string | null
}

// Any address in a message (a database error can quote one) is written as
// [address]: the log names people by Mindbody client id only.
const noAddress = (s: string) => s.replace(/\S+@\S+/g, '[address]')
const messageOf = (e: unknown) => noAddress(e instanceof Error ? e.message : String(e))

// The number a client's WhatsApp goes to, or null. A number no WhatsApp can be
// sent to (the 6000-0000 the desks type for "no phone", a digit missing, a
// foreign number without its country code) is no number: the client is
// written to by email, or not at all. The sender is not asked: it would
// refuse, and its refusal used to be logged as an error for every such client.
function whatsAppPhone(written: string | null): string | null {
  const phone = normalizePhoneForWati(written)
  return phone && isSendableWhatsAppNumber(phone) ? phone : null
}

/**
 * GET /api/cron/lifecycle — daily relationship notifications.
 *
 * 1. Client sync: incremental (LastModifiedDate) + rolling full backfill so
 *    mb_clients mirrors Mindbody (needed because Mindbody can't filter by
 *    birthdate).
 * 2. Welcome: clients created in the last 3 days → bienvenida (WA + email).
 * 3. First-visit thanks: bookings completed in the last 3 days whose client
 *    has no earlier Mindbody visit → gracias + Google review ask.
 * 4. Birthday: mb_clients whose birth month/day is today (Panama) → felicitación.
 *
 * Every send is guarded by the lifecycle_notifications once-only ledger.
 *
 * The mailer (offer emails), once its migration has run:
 * - the sync keeps Mindbody's "send promotional emails" flag in
 *   mb_clients.promo_email_ok. Unticked is Mindbody's default here (nearly
 *   every client, every new one), so only a flag seen going from true to
 *   false records a "no" for the address (source mindbody_no), once;
 * - an address whose latest answer is "no" gets no email here (WhatsApp is
 *   unchanged);
 * - the birthday email gives way to the planner's birthday gift for a client
 *   the planner will write to (the gift on, with an offer, not paused; a
 *   usable address that said yes; not in the comparison group; a birth date
 *   that is not a filler, by the planner's own test). The WhatsApp greeting
 *   still goes.
 * - with MAILER_SECRET set, every email here carries the "Darme de baja"
 *   footer and the one-click unsubscribe headers.
 * Before the migration every email goes exactly as it did before the mailer.
 * After it, answers that cannot be read (any failure but "not migrated")
 * mean no welcome, thanks or birthday email that run: never one to someone
 * who said no. WhatsApp is unaffected. Settings that cannot be read only turn
 * the footer and the birthday hand-over off; the answers are still read.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  // Insert-once claim: returns true only for the run that wins the row.
  const claimOnce = async (
    clientKey: string,
    kind: 'welcome' | 'first_visit' | 'birthday',
    year: number
  ): Promise<boolean> => {
    const { data } = await supabase
      .from('lifecycle_notifications')
      .upsert(
        { client_key: clientKey, kind, year },
        { onConflict: 'client_key,kind,year', ignoreDuplicates: true }
      )
      .select('id')
    return !!data && data.length > 0
  }

  const recordChannels = async (clientKey: string, kind: string, year: number, ch: LedgerChannels) => {
    await supabase
      .from('lifecycle_notifications')
      .update({ channel_wa: ch.wa, channel_email: ch.email })
      .eq('client_key', clientKey)
      .eq('kind', kind)
      .eq('year', year)
  }

  // promo_email_ok as stored for these clients (a client not in the copy yet
  // is absent), or null when it cannot be read: the page is then written
  // without the flag, so a change is still seen on a later run.
  const storedFlags = async (ids: string[]): Promise<Map<string, boolean | null> | null> => {
    const { data, error } = await supabase.from('mb_clients').select('id, promo_email_ok').in('id', ids)
    if (error) {
      if (!isMissingColumn(error)) console.error(`Client sync could not read the promotional-email flags: ${noAddress(error.message)}`)
      return null
    }
    return new Map(
      ((data ?? []) as Array<{ id: string; promo_email_ok: boolean | null }>).map(r => [String(r.id), r.promo_email_ok ?? null])
    )
  }

  // Records Mindbody's "no" for the client's address. False only when the
  // write failed; an unusable or placeholder address has nothing to record.
  const recordMindbodyNo = async (clientId: string, raw: string | null): Promise<boolean> => {
    const email = normalizeEmail(raw)
    if (!email || isPlaceholderEmail(email)) return true
    try {
      await recordConsent(supabase, { email, clientId, status: 'no', source: 'mindbody_no' })
      return true
    } catch (e) {
      console.error(`Client sync could not record Mindbody's "no" for client ${clientId}: ${messageOf(e)}`)
      return false
    }
  }

  // Writes one page of Mindbody clients to mb_clients, with Mindbody's flag in
  // promo_email_ok. Unticked is Mindbody's default, not an answer: only a flag
  // stored true that Mindbody now sends false is the client's "no". It is
  // recorded before the page is written; a "no" that cannot be recorded
  // leaves the stored flag true, so the next run sees the change again. A
  // new client, or one whose flag was not known, is stored with the flag and
  // nothing recorded. A client Mindbody sends without the flag keeps the
  // stored one. Without the column (the mailer's migration not run) the page
  // is written as before. Answers how many clients were written.
  const storeClients = async (clients: MindbodyClientSummary[]): Promise<number> => {
    const rows = clients.map(c => ({
      id: String(c.Id),
      first_name: c.FirstName,
      last_name: c.LastName,
      email: c.Email,
      phone: c.MobilePhone,
      birth_date: c.BirthDate ? c.BirthDate.slice(0, 10) : null,
      creation_date: c.CreationDate,
      updated_at: new Date().toISOString(),
    }))
    const flags = await storedFlags(rows.map(r => r.id))
    let payload: Array<Record<string, unknown>> = rows
    if (flags) {
      payload = []
      for (let i = 0; i < rows.length; i++) {
        const before = flags.get(rows[i].id) ?? null
        const given = clients[i].SendPromotionalEmails
        let flag = typeof given === 'boolean' ? given : before
        if (flag === false && before === true && !(await recordMindbodyNo(rows[i].id, rows[i].email))) flag = before
        payload.push({ ...rows[i], promo_email_ok: flag })
      }
    }
    let { error } = await supabase.from('mb_clients').upsert(payload, { onConflict: 'id' })
    if (error && flags && isMissingColumn(error)) {
      ;({ error } = await supabase.from('mb_clients').upsert(rows, { onConflict: 'id' }))
    }
    if (error) {
      console.error(`Client sync could not write ${rows.length} clients: ${noAddress(error.message)}`)
      return 0
    }
    return rows.length
  }

  const now = new Date()
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)

  // ========== 1a. Incremental client sync ==========
  let syncedClients = 0
  try {
    let offset = 0
    while (true) {
      const { clients, pagination } = await getClients({
        lastModifiedDate: threeDaysAgo.toISOString(),
        limit: PAGE,
        offset,
      })
      if (clients.length > 0) syncedClients += await storeClients(clients)
      const total = pagination?.TotalResults ?? clients.length
      offset += PAGE
      if (offset >= total || clients.length < PAGE) break
    }
  } catch (err) {
    console.error('Incremental client sync failed:', err)
  }

  // ========== 1b. Rolling full backfill (birthday coverage) ==========
  let backfilled = 0
  let backfillDone = false
  try {
    const { data: stateRow } = await supabase
      .from('lifecycle_state')
      .select('value')
      .eq('key', 'client_backfill')
      .maybeSingle()
    const state = (stateRow?.value as { offset?: number; done?: boolean } | null) || {}
    backfillDone = !!state.done
    if (!backfillDone) {
      let offset = state.offset ?? 0
      for (let page = 0; page < BACKFILL_PAGES_PER_RUN; page++) {
        const { clients, pagination } = await getClients({ limit: PAGE, offset })
        if (clients.length > 0) backfilled += await storeClients(clients)
        const total = pagination?.TotalResults ?? 0
        offset += PAGE
        if (offset >= total || clients.length < PAGE) {
          backfillDone = true
          break
        }
      }
      await supabase.from('lifecycle_state').upsert(
        { key: 'client_backfill', value: { offset, done: backfillDone }, updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      )
    }
  } catch (err) {
    console.error('Client backfill failed:', err)
  }

  // ========== The mailer: settings, consent, footer ==========
  // Null before the mailer's migration ('not migrated': every email then goes
  // as before, no consent check, no footer, the birthday email sent), or when
  // its settings cannot be read (no footer, no hand-over; the answers are
  // still read below).
  let mailer: MailerSettings | null = null
  let migrated = true
  try {
    const read = await readSettingsIfMigrated(supabase)
    if (read === 'not migrated') migrated = false
    else mailer = read
  } catch (e) {
    console.error(`[mailer] lifecycle could not read the mailer settings; no footer or birthday hand-over this run: ${messageOf(e)}`)
  }
  // The footer's link needs the signing key, and the mailer's tables to record the "no" it brings.
  const withFooter = mailer !== null && !!process.env.MAILER_SECRET

  // The latest answer per address. 'as before' only when the mailer is not
  // migrated (no answers exist); 'unknown' when they could not be read for
  // any other reason: that section then sends no email at all.
  type Consent = Map<string, ConsentStatus> | 'as before' | 'unknown'
  const consentOf = async (what: string, emails: Array<string | null | undefined>): Promise<Consent> => {
    if (!migrated) return 'as before'
    const wanted = emails.filter((e): e is string => !!e)
    if (wanted.length === 0) return new Map()
    try {
      return await latestConsent(supabase, wanted)
    } catch (e) {
      if (e instanceof MailerNotMigrated) return 'as before'
      console.error(`[mailer] lifecycle could not read consent; no ${what} email this run: ${messageOf(e)}`)
      return 'unknown'
    }
  }

  // The address a lifecycle email goes to: none when the client has none, or
  // said no, or the answers could not be read.
  const emailFor = (raw: string | null | undefined, consent: Consent): string | null => {
    if (consent === 'unknown') return null
    const email = raw?.trim() || null
    const key = normalizeEmail(email)
    return email && !(key && consent !== 'as before' && consent.get(key) === 'no') ? email : null
  }

  // One lifecycle email, with the footer and the unsubscribe headers when they are on.
  const sendRelation = (to: string, build: (unsubscribeUrl?: string) => { subject: string; html: string }) => {
    const key = withFooter ? normalizeEmail(to) : null
    const mail = build(key ? unsubscribeUrl(key) : undefined)
    return sendEmail({
      to,
      subject: mail.subject,
      html: mail.html,
      kind: 'relation',
      ...(key ? { headers: unsubscribeHeaders(key) } : {}),
    })
  }

  // ========== 2. Welcome (new clients, last 3 days) ==========
  let welcomesSent = 0
  {
    const { data: fresh } = await supabase
      .from('mb_clients')
      .select('id, first_name, email, phone')
      .gte('creation_date', threeDaysAgo.toISOString())
      .limit(200)
    const consent = await consentOf('welcome', (fresh || []).map(c => c.email as string | null))
    for (const c of fresh || []) {
      if (welcomesSent >= WELCOME_CAP) break
      const clientId = c.id as string
      const name = (c.first_name as string | null)?.trim()
      const phone = whatsAppPhone(c.phone as string | null)
      const email = emailFor(c.email as string | null, consent)
      if (!name || (!phone && !email)) continue
      if (!(await claimOnce(clientId, 'welcome', 0))) continue

      const ch: LedgerChannels = { wa: false, email: false }
      if (phone && isWatiConfigured()) {
        const r = await sendWelcome({ clientName: name, clientPhone: phone })
        ch.wa = !!r.result
        if (!r.result) console.error(`Welcome WA failed for ${clientId}:`, JSON.stringify(r).slice(0, 200))
      }
      if (email && isEmailConfigured()) {
        const r = await sendRelation(email, unsubscribe => welcomeEmail({ clientName: name, unsubscribeUrl: unsubscribe }))
        ch.email = r.ok
        if (!r.ok) console.error(`Welcome email failed for ${clientId}: ${messageOf(r.error ?? 'no answer')}`)
      }
      await recordChannels(clientId, 'welcome', 0, ch)
      if (ch.wa || ch.email) welcomesSent++
    }
  }

  // ========== 3. First-visit thanks ==========
  let firstVisitsSent = 0
  {
    const { data: recentDone } = await supabase
      .from('bookings')
      .select('mindbody_client_id, client_name, client_email, client_phone, location_id, appointment_start')
      .eq('status', 'completed')
      .gte('appointment_start', threeDaysAgo.toISOString())
      .order('appointment_start', { ascending: true })
      .limit(200)

    const consent = await consentOf('first-visit', (recentDone || []).map(b => b.client_email as string | null))
    const seen = new Set<string>()
    for (const b of recentDone || []) {
      if (firstVisitsSent >= FIRST_VISIT_CAP) break
      const clientId = String(b.mindbody_client_id)
      if (!clientId || clientId === 'null' || seen.has(clientId)) continue
      seen.add(clientId)

      // Verify against Mindbody that this really was their FIRST visit —
      // our bookings table only goes back to when ingestion started.
      try {
        const { visits, pagination } = await getClientVisits({
          clientId,
          startDate: '2020-01-01',
          endDate: new Date(new Date(b.appointment_start as string).getTime() - 12 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10),
        })
        const priorVisits = pagination?.TotalResults ?? visits.length
        if (priorVisits > 0) continue
      } catch (err) {
        console.error(`Visit check failed for client ${clientId} — skipping:`, err)
        continue
      }

      const name = (b.client_name as string | null)?.trim()?.split(/\s+/)[0]
      const phone = whatsAppPhone(b.client_phone as string | null)
      const email = emailFor(b.client_email as string | null, consent)
      if (!name || (!phone && !email)) continue
      if (!(await claimOnce(clientId, 'first_visit', 0))) continue

      const ch: LedgerChannels = { wa: false, email: false }
      if (phone && isWatiConfigured()) {
        const r = await sendFirstVisitThanks({
          clientName: name,
          clientPhone: phone,
          reviewUrl: REVIEW_URLS[(b.location_id as number) || 1] || REVIEW_URLS[1],
        })
        ch.wa = !!r.result
        if (!r.result) console.error(`First-visit WA failed for ${clientId}:`, JSON.stringify(r).slice(0, 200))
      }
      if (email && isEmailConfigured()) {
        const r = await sendRelation(email, unsubscribe =>
          firstVisitEmail({ clientName: name, locationId: b.location_id as number | null, unsubscribeUrl: unsubscribe })
        )
        ch.email = r.ok
        if (!r.ok) console.error(`First-visit email failed for ${clientId}: ${messageOf(r.error ?? 'no answer')}`)
      }
      await recordChannels(clientId, 'first_visit', 0, ch)
      if (ch.wa || ch.email) firstVisitsSent++
    }
  }

  // ========== 4. Birthdays (today, Panama time) ==========
  let birthdaysSent = 0
  {
    const panama = new Date(now.toLocaleString('en-US', { timeZone: 'America/Panama' }))
    const year = panama.getFullYear()
    const birthMd = (panama.getMonth() + 1) * 100 + panama.getDate()
    // The planner sends the birthday gift today (its own conditions, read per client below).
    const gift = mailer?.flows.birthday
    const handOver = withFooter && !!gift?.enabled && !!gift.offer.offerName.trim() && !mailer?.global.paused
    const { data: bdayRows } = await supabase
      .from('mb_clients')
      .select('id, first_name, email, phone, birth_date, creation_date')
      .eq('birth_md', birthMd)
      .limit(200)
    const bdays = (bdayRows ?? []) as BirthdayRow[]
    const consent = await consentOf('birthday', bdays.map(c => c.email))
    for (const c of bdays) {
      if (birthdaysSent >= BIRTHDAY_CAP) break
      const clientId = String(c.id)
      const name = c.first_name?.trim()
      const phone = whatsAppPhone(c.phone)
      let email = emailFor(c.email, consent)
      const address = normalizeEmail(email)
      if (
        handOver &&
        address &&
        !isPlaceholderEmail(address) &&
        consent instanceof Map &&
        consent.get(address) === 'yes' &&
        !isHoldout(clientId, 'birthday') &&
        // The planner skips a filler birth date: such a client keeps the plain greeting.
        !isFillerBirthDate(c.birth_date, c.creation_date)
      ) {
        email = null // the planner's birthday gift goes instead
      }
      if (!name || (!phone && !email)) continue
      if (!(await claimOnce(clientId, 'birthday', year))) continue

      const ch: LedgerChannels = { wa: false, email: false }
      if (phone && isWatiConfigured()) {
        const r = await sendBirthday({ clientName: name, clientPhone: phone })
        ch.wa = !!r.result
        if (!r.result) console.error(`Birthday WA failed for ${clientId}:`, JSON.stringify(r).slice(0, 200))
      }
      if (email && isEmailConfigured()) {
        const r = await sendRelation(email, unsubscribe => birthdayEmail({ clientName: name, unsubscribeUrl: unsubscribe }))
        ch.email = r.ok
        if (!r.ok) console.error(`Birthday email failed for ${clientId}: ${messageOf(r.error ?? 'no answer')}`)
      }
      await recordChannels(clientId, 'birthday', year, ch)
      if (ch.wa || ch.email) birthdaysSent++
    }
  }

  return NextResponse.json({
    syncedClients,
    backfilled,
    backfillDone,
    welcomesSent,
    firstVisitsSent,
    birthdaysSent,
  })
}
