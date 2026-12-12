import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sendEmailBatch, isEmailConfigured } from '@/lib/email/resend'
import {
  birthdayGiftEmail,
  secondVisitEmail,
  winbackEmail,
  offerBookUrl,
  type OfferEmailInput,
} from '@/lib/email/templates/offers'
import { panamaToday } from '@/lib/bookingPanel/dates'
import { latestConsent, normalizeEmail } from '@/lib/mailer/consent'
import { isPlaceholderEmail } from '@/lib/mailer/placeholders'
import { unsubscribeHeaders, unsubscribeUrl } from '@/lib/mailer/unsubscribeToken'
import { MAILER_FLOWS, readMailerSettings, writeGlobal } from '@/lib/mailer/settings'
import { deliverabilityCounts, deliverabilityVerdict } from '@/lib/mailer/deliverability'
import type { MailerFlow } from '@/lib/mailer/types'

export const maxDuration = 120

const RUN_MAX = 500
const BATCH = 100
const IN_CHUNK = 500
/** A row due longer ago than this is not sent (a late birthday, a flood after a long pause). */
const STALE_MS = 48 * 3_600_000

interface QueuedRow {
  id: string
  email: string
  client_id: string
  flow: string
  step: number
  offer_code: string | null
  scheduled_for: string
}
interface OfferRow {
  code: string
  offer_name: string
  valid_until: string
  weekdays: number[] | null
  active: boolean | null
}
type SkipReason = 'stale' | 'no_consent' | 'flow_off' | 'no_offer'

/** 9:00–18:59 in Panama (UTC-5 all year, no summer time). */
function isSendingHour(now: Date): boolean {
  const panamaHour = (now.getUTCHours() + 24 - 5) % 24
  return panamaHour >= 9 && panamaHour < 19
}

// Any address in a message (Resend's errors can quote one) is written as
// [address]: the log names people by email_sends id only.
const noAddress = (s: string) => s.replace(/\S+@\S+/g, '[address]')

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** The email for the row's flow and step (second visit 1 | 2; win-back step = the mark 60 | 120 | 180). */
function render(flow: MailerFlow, step: number, d: OfferEmailInput): { subject: string; html: string } {
  if (flow === 'birthday') return birthdayGiftEmail(d)
  if (flow === 'second_visit') return secondVisitEmail(d, step === 2 ? 2 : 1)
  return winbackEmail(d, step === 180 ? 180 : step === 120 ? 120 : 60)
}

async function readOffers(db: SupabaseClient, codes: string[]): Promise<Map<string, OfferRow>> {
  const out = new Map<string, OfferRow>()
  for (const part of chunks([...new Set(codes)], IN_CHUNK)) {
    const { data, error } = await db
      .from('email_offers')
      .select('code, offer_name, valid_until, weekdays, active')
      .in('code', part)
    if (error) throw new Error(`offers: ${error.message}`)
    for (const o of (data ?? []) as OfferRow[]) out.set(o.code, o)
  }
  return out
}

async function readFirstNames(db: SupabaseClient, clientIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const part of chunks([...new Set(clientIds)], IN_CHUNK)) {
    const { data, error } = await db.from('mb_clients').select('id, first_name').in('id', part)
    if (error) throw new Error(`client names: ${error.message}`)
    for (const c of (data ?? []) as Array<{ id: string; first_name: string | null }>) {
      out.set(String(c.id), (c.first_name ?? '').trim())
    }
  }
  return out
}

/**
 * GET /api/cron/mailer-send — every 10 minutes, 9:00–19:00 Panama.
 *
 * Sends the queued offer emails that are due (the planner queues them):
 * 1. Nothing at all without MAILER_SECRET or the Resend key, or outside
 *    9:00–18:59 Panama (rows stay queued).
 * 2. Nothing while the owner's pause is on; the safety check over the last 7
 *    days (from the owner's last resume, when later) turns the pause on by
 *    itself and stops.
 * 3. Up to 500 due rows. A row due more than 48 hours ago is not sent (stale).
 *    Each other row is checked again at send time: the address's latest
 *    consent must still be yes (no_consent), the flow still on (flow_off),
 *    the offer still there, on and not past its end (no_offer).
 * 4. Batches of 100 through Resend, each with the one-click unsubscribe
 *    headers. A row is claimed before its batch goes, so it is sent at most
 *    once even when its result cannot be written.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!process.env.MAILER_SECRET || !isEmailConfigured()) {
    return NextResponse.json({ skipped: 'not configured' })
  }
  const now = new Date()
  if (!isSendingHour(now)) return NextResponse.json({ skipped: 'outside hours' })

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

  try {
    const settings = await readMailerSettings(db)
    if (settings.global.paused) return NextResponse.json({ skipped: 'paused' })

    const verdict = deliverabilityVerdict(await deliverabilityCounts(db, now, settings.global.resumedAt))
    if (!verdict.ok) {
      await writeGlobal(db, { paused: true, pausedReason: verdict.reason })
      console.error(`[mailer] offer emails paused: ${verdict.reason}`)
      return NextResponse.json({ skipped: 'paused', reason: verdict.reason })
    }

    const { data, error } = await db
      .from('email_sends')
      .select('id, email, client_id, flow, step, offer_code, scheduled_for')
      .eq('status', 'queued')
      .lte('scheduled_for', now.toISOString())
      .order('scheduled_for', { ascending: true })
      .limit(RUN_MAX)
    if (error) throw new Error(`queue: ${error.message}`)
    const queued = (data ?? []) as QueuedRow[]
    if (queued.length === 0) return NextResponse.json({ sent: 0, failed: 0, skipped: 0 })

    const skips: Record<SkipReason, string[]> = { stale: [], no_consent: [], flow_off: [], no_offer: [] }
    // Stale rows are decided first: they cost no consent, offer or name lookups.
    const rows: QueuedRow[] = []
    for (const r of queued) {
      if (now.getTime() - Date.parse(r.scheduled_for) > STALE_MS) skips.stale.push(r.id)
      else rows.push(r)
    }

    const [consent, offers, names] = await Promise.all([
      latestConsent(db, rows.map((r) => r.email)),
      readOffers(db, rows.flatMap((r) => (r.offer_code ? [r.offer_code] : []))),
      readFirstNames(db, rows.map((r) => String(r.client_id))),
    ])

    const today = panamaToday(now)
    const ready: Array<{ id: string; to: string; subject: string; html: string }> = []
    for (const r of rows) {
      const to = normalizeEmail(r.email)
      if (!to || isPlaceholderEmail(to) || consent.get(to) !== 'yes') {
        skips.no_consent.push(r.id)
        continue
      }
      const flow = (MAILER_FLOWS as readonly string[]).includes(r.flow) ? settings.flows[r.flow as MailerFlow] : null
      if (!flow?.enabled) {
        skips.flow_off.push(r.id)
        continue
      }
      const offer = r.offer_code ? offers.get(r.offer_code) : undefined
      if (!offer || offer.active === false || String(offer.valid_until) < today) {
        skips.no_offer.push(r.id)
        continue
      }
      const mail = render(flow.flow, r.step, {
        firstName: names.get(String(r.client_id)) ?? '',
        offerName: offer.offer_name,
        shortText: flow.offer.shortText,
        code: offer.code,
        validUntil: String(offer.valid_until),
        // The days the booking check holds the code to.
        weekdays: offer.weekdays ?? flow.offer.weekdays,
        bookUrl: offerBookUrl({ code: offer.code, flow: flow.flow, step: r.step, serviceId: flow.offer.serviceId }),
        unsubscribeUrl: unsubscribeUrl(to),
      })
      ready.push({ id: r.id, to, ...mail })
    }

    // A skip that cannot be written leaves the row queued: the next run looks at it again.
    for (const [reason, ids] of Object.entries(skips)) {
      for (const part of chunks(ids, IN_CHUNK)) {
        const { error: skipError } = await db
          .from('email_sends')
          .update({ status: 'skipped', skip_reason: reason })
          .in('id', part)
          .eq('status', 'queued')
        if (skipError) console.error(`[mailer] could not mark ${part.length} rows ${reason}: ${skipError.message}`)
      }
    }

    let sent = 0
    let failed = 0
    for (const batch of chunks(ready, BATCH)) {
      // Claim the rows: another run cannot take them, and once the batch has
      // gone none of them is queued again, whatever happens to the writes below.
      const { data: claimed, error: claimError } = await db
        .from('email_sends')
        .update({ status: 'failed', skip_reason: 'sending' })
        .in('id', batch.map((b) => b.id))
        .eq('status', 'queued')
        .select('id')
      if (claimError) {
        console.error(`[mailer] could not claim a batch of ${batch.length}: ${claimError.message}`)
        break
      }
      const mine = new Set(((claimed ?? []) as Array<{ id: string }>).map((c) => c.id))
      const items = batch.filter((b) => mine.has(b.id))
      if (items.length === 0) continue

      const result = await sendEmailBatch(
        items.map((b) => ({ to: b.to, subject: b.subject, html: b.html, headers: unsubscribeHeaders(b.to) }))
      )
      if (!result.ok) console.error(`[mailer] Resend refused a batch of ${items.length}: ${noAddress(result.error ?? 'no answer')}`)
      const sentAt = new Date().toISOString()
      // A null id is an email Resend did not take, even in a batch it answered ok.
      const outcomes = await Promise.all(
        items.map((b, i) => {
          const resendId = result.ids[i]
          if (resendId) {
            sent++
            return db
              .from('email_sends')
              .update({ status: 'sent', resend_id: resendId, sent_at: sentAt, skip_reason: null })
              .eq('id', b.id)
          }
          failed++
          return db
            .from('email_sends')
            .update({ status: 'failed', skip_reason: (result.error || 'no_id').slice(0, 300) })
            .eq('id', b.id)
        })
      )
      const unwritten = items.filter((_, i) => outcomes[i].error).map((b) => b.id)
      if (unwritten.length) console.error(`[mailer] could not record the result of email_sends ${unwritten.join(', ')}`)
    }

    const skipped = Object.values(skips).reduce((n, ids) => n + ids.length, 0)
    console.info(`[mailer] sender: ${sent} sent, ${failed} failed, ${skipped} skipped`)
    return NextResponse.json({
      sent,
      failed,
      skipped,
      skippedBy: Object.fromEntries(Object.entries(skips).map(([k, ids]) => [k, ids.length])),
    })
  } catch (e) {
    console.error(`[mailer] sender failed: ${noAddress(e instanceof Error ? e.message : String(e))}`)
    return NextResponse.json({ error: 'sender failed' }, { status: 500 })
  }
}
