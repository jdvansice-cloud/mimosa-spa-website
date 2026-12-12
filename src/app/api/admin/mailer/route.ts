import { NextRequest, NextResponse } from 'next/server'
import { createClient as createServiceClient, type SupabaseClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/auth/require-admin'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { isEmailConfigured, sendEmail } from '@/lib/email/resend'
import { offerBookUrl, offerEmailFor } from '@/lib/email/templates/offers'
import { addDays, panamaToday } from '@/lib/bookingPanel/dates'
import { latestConsentRows, normalizeEmail, recordConsent } from '@/lib/mailer/consent'
import { readSettingsIfMigrated } from '@/lib/mailer/migrated'
import { MAILER_FLOWS, writeFlowSettings, writeGlobal, type MailerSettings } from '@/lib/mailer/settings'
import { unsubscribeHeaders, unsubscribeUrl } from '@/lib/mailer/unsubscribeToken'
import { readArrocha, readConsentCounts, readFlowResults, readTodayQueue } from '@/lib/mailer/stats'
import type { MailerFlow, OfferSettings } from '@/lib/mailer/types'

// The owner's mailer page (/admin/correos): every flow on or off and its gift,
// a test email to the signed-in admin, pause and resume, one address's consent
// (look up, set a "no"), the Arrocha campaign code, and the numbers. Full
// admins only. The log names no person: counts and flows only.

const NOT_MIGRATED = 'Falta correr la migración de correos'
const PAUSED_BY_ADMIN = 'Pausado desde el panel de administración'
/** The first time win-back is switched on, it also reaches the clients already past a mark, over this many days. */
const CATCHUP_DAYS = 14
/** The step each flow's test email shows: the first one the clients get. */
const TEST_STEP: Record<MailerFlow, number> = { birthday: 1, second_visit: 1, winback: 60 }
const TEST_CODE = 'PRUEBA'

const service = () => createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const notMigrated = () => NextResponse.json({ error: NOT_MIGRATED, migrated: false }, { status: 409 })
/**
 * An admin (requireAdmin), and not a branch desk: an admin locked to one
 * spa's gift cards has the 'admin' role too, but this page is the owner's.
 * When who is signed in cannot be told, the answer is no.
 */
async function denyUnlessFullAdmin(): Promise<Response | null> {
  const denied = await requireAdmin()
  if (denied) return denied
  const admin = await getGiftCardAdminContext()
  if (!admin || admin.locationConfigId) return NextResponse.json({ error: 'Acceso denegado' }, { status: 403 })
  return null
}

// Any address in a message is written as [address].
const noAddress = (s: string) => s.replace(/\S+@\S+/g, '[address]')
const isFlow = (v: unknown): v is MailerFlow => (MAILER_FLOWS as readonly unknown[]).includes(v)
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Whole numbers 0–6 (getDay(), 0 = Sunday), once each and in order; null when any is not one, or none is given. */
function readWeekdays(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length === 0) return null
  if (!v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null
  return [...new Set(v as number[])].sort((a, b) => a - b)
}

/** The gift as the admin sent it, checked; or why it is refused. */
function readOffer(v: unknown): OfferSettings | string {
  if (!isRecord(v)) return 'Falta el regalo'
  const { offerName, shortText, validDays, weekdays, serviceId } = v
  if (typeof offerName !== 'string' || offerName.trim().length > 80) return 'El nombre del regalo debe tener hasta 80 caracteres'
  if (typeof shortText !== 'string' || shortText.trim().length > 200) return 'El texto corto debe tener hasta 200 caracteres'
  if (!Number.isInteger(validDays) || (validDays as number) < 1 || (validDays as number) > 90) return 'Los días de validez deben ser un número entero entre 1 y 90'
  const days = readWeekdays(weekdays)
  if (!days) return 'Elige al menos un día de la semana'
  if (serviceId !== null && (!Number.isInteger(serviceId) || (serviceId as number) <= 0)) return 'El tratamiento no es válido'
  return {
    offerName: offerName.trim(),
    shortText: shortText.trim(),
    validDays: validDays as number,
    weekdays: days,
    serviceId: serviceId as number | null,
  }
}

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json()
    return isRecord(body) ? body : null
  } catch {
    return null
  }
}

/** The treatments the email's button can open (visible on the site); none when they cannot be read. */
async function readTreatments(db: SupabaseClient): Promise<Array<{ id: number; name: string }>> {
  const { data, error } = await db.from('treatment_settings').select('mindbody_service_id, service_name').eq('is_visible', true)
  if (error) {
    console.error(`[mailer] admin: treatments not read: ${error.message}`)
    return []
  }
  return ((data ?? []) as Array<{ mindbody_service_id: number; service_name: string }>)
    .map((t) => ({ id: Number(t.mindbody_service_id), name: String(t.service_name ?? '') }))
    .filter((t) => Number.isInteger(t.id) && t.id > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * One section of the numbers, or null when its read failed (logged by name,
 * never passed off as zeros). The settings and the controls never wait on it.
 */
async function section<T>(name: string, read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (e) {
    console.error(`[mailer] admin page: ${name} not read: ${noAddress(e instanceof Error ? e.message : String(e))}`)
    return null
  }
}

/**
 * GET /api/admin/mailer — the page's data: settings (every flow and the
 * pause), the treatments the button can open, whether sending is set up, and
 * the numbers: today's queue per flow, the last 7 and 30 days per flow, the
 * yeses by source, the Arrocha codes and sign-ups. A numbers section that
 * cannot be read comes back null with `statsError: true`; the settings still
 * come, so the owner can always pause or switch a flow off. Only a failed
 * settings read is a 500. Before the migration: `{ migrated: false }`.
 */
export async function GET() {
  const denied = await denyUnlessFullAdmin()
  if (denied) return denied

  const db = service()
  const now = new Date()
  let settings: MailerSettings | 'not migrated'
  try {
    settings = await readSettingsIfMigrated(db)
  } catch (e) {
    console.error(`[mailer] admin page: settings not read: ${noAddress(e instanceof Error ? e.message : String(e))}`)
    return bad('No se pudieron leer los ajustes de correos', 500)
  }
  if (settings === 'not migrated') return NextResponse.json({ migrated: false })

  const [today, results, consent, arrocha, treatments] = await Promise.all([
    section('today', readTodayQueue(db, now)),
    section('results', readFlowResults(db, now)),
    section('consent', readConsentCounts(db, now)),
    section('arrocha', readArrocha(db, now)),
    readTreatments(db),
  ])
  return NextResponse.json({
    migrated: true,
    settings,
    treatments,
    configured: { mailerSecret: !!process.env.MAILER_SECRET, resend: isEmailConfigured() },
    today,
    results,
    consent,
    arrocha,
    statsError: [today, results, consent, arrocha].some((v) => v === null),
  })
}

/**
 * PUT /api/admin/mailer `{ flow, enabled, offer }` — one flow on or off, and
 * its gift. A flow is switched on only with a gift named. The first time
 * win-back is switched on, its catch-up (clients already past a mark) runs
 * for 14 days from today.
 */
export async function PUT(request: NextRequest) {
  const denied = await denyUnlessFullAdmin()
  if (denied) return denied

  const body = await readBody(request)
  if (!body) return bad('Solicitud no válida')
  const { flow, enabled } = body
  if (!isFlow(flow)) return bad('Flujo desconocido')
  if (typeof enabled !== 'boolean') return bad('Indica si el flujo está encendido o apagado')
  const offer = readOffer(body.offer)
  if (typeof offer === 'string') return bad(offer)
  if (enabled && !offer.offerName) return bad('Falta el nombre del regalo')

  const db = service()
  try {
    const settings = await readSettingsIfMigrated(db)
    if (settings === 'not migrated') return notMigrated()
    // The flow first: if the catch-up date then fails to save, switching win-back on again sets it.
    await writeFlowSettings(db, { flow, enabled, offer })
    if (flow === 'winback' && enabled && settings.global.winbackCatchupUntil === null) {
      await writeGlobal(db, { winbackCatchupUntil: addDays(panamaToday(new Date()), CATCHUP_DAYS) })
    }
    console.info(`[mailer] admin: ${flow} ${enabled ? 'on' : 'off'}`)
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error(`[mailer] admin: ${flow} not saved: ${noAddress(e instanceof Error ? e.message : String(e))}`)
    return bad('No se pudo guardar', 500)
  }
}

/** The flow's first email, as the sender renders it, with the code PRUEBA, to the signed-in admin only. */
async function sendTest(settings: MailerSettings, flow: unknown): Promise<NextResponse> {
  if (!isFlow(flow)) return bad('Flujo desconocido')
  if (!process.env.MAILER_SECRET) {
    return bad('Falta configurar MAILER_SECRET: sin ella no se puede firmar el enlace para darse de baja.')
  }
  if (!isEmailConfigured()) return bad('Falta la clave de Resend: no se puede enviar correo.')
  const s = settings.flows[flow]
  if (!s.offer.offerName.trim()) return bad('Falta el nombre del regalo')

  // The address of whoever is signed in (auth.getUser()), never one typed in the request.
  const to = normalizeEmail((await getGiftCardAdminContext())?.email)
  if (!to) return bad('Tu usuario no tiene un correo para recibir la prueba')

  const step = TEST_STEP[flow]
  const mail = offerEmailFor(flow, step, {
    firstName: '',
    offerName: s.offer.offerName,
    shortText: s.offer.shortText,
    code: TEST_CODE,
    validUntil: addDays(panamaToday(new Date()), s.offer.validDays),
    weekdays: s.offer.weekdays,
    bookUrl: offerBookUrl({ code: TEST_CODE, flow, step, serviceId: s.offer.serviceId }),
    unsubscribeUrl: unsubscribeUrl(to),
  })
  const result = await sendEmail({
    to,
    subject: `[Prueba] ${mail.subject}`,
    html: mail.html,
    headers: unsubscribeHeaders(to),
    kind: 'offer',
  })
  if (!result.ok) {
    console.error(`[mailer] admin: ${flow} test email refused: ${noAddress(result.error ?? 'no answer')}`)
    return bad('Resend no aceptó el correo de prueba. Inténtalo de nuevo en unos minutos.', 502)
  }
  console.info(`[mailer] admin: ${flow} test email sent`)
  return NextResponse.json({ ok: true })
}

const CODE_PATTERN = /^[A-Z0-9-]{4,20}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A real calendar date written YYYY-MM-DD. */
const isDate = (v: unknown): v is string =>
  typeof v === 'string' && DATE_PATTERN.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v

/** The Arrocha code: shared, first visit only, not tied to a flow or a client. */
async function createCampaignCode(db: SupabaseClient, body: Record<string, unknown>): Promise<NextResponse> {
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : ''
  if (!CODE_PATTERN.test(code)) return bad('El código debe tener de 4 a 20 letras (sin acentos), números o guiones')
  const offerName = typeof body.offerName === 'string' ? body.offerName.trim() : ''
  if (!offerName) return bad('Falta el nombre de la oferta')
  if (offerName.length > 80) return bad('El nombre de la oferta debe tener hasta 80 caracteres')
  const weekdays = readWeekdays(body.weekdays)
  if (!weekdays) return bad('Elige al menos un día de la semana')
  const validUntil = body.validUntil
  if (!isDate(validUntil)) return bad('La fecha final no es válida')
  if (validUntil < panamaToday(new Date())) return bad('La fecha final ya pasó')
  const promotionId = body.promotionId ?? null
  if (promotionId !== null && (typeof promotionId !== 'string' || !UUID_PATTERN.test(promotionId))) {
    return bad('La promoción no es válida')
  }

  const { data: existing, error: readError } = await db.from('email_offers').select('code').eq('code', code).maybeSingle()
  if (readError) throw new Error(`campaign code: ${readError.message}`)
  if (existing) return bad('Ese código ya existe', 409)

  const { error } = await db.from('email_offers').insert({
    code,
    kind: 'campaign',
    flow: null,
    offer_name: offerName,
    weekdays,
    valid_until: validUntil,
    first_visit_only: true,
    promotion_id: promotionId,
    client_id: null,
    active: true,
  })
  // Created by another request in between.
  if (error?.code === '23505') return bad('Ese código ya existe', 409)
  if (error) throw new Error(`campaign code: ${error.message}`)
  console.info('[mailer] admin: campaign code created')
  return NextResponse.json({ ok: true, code })
}

/**
 * POST /api/admin/mailer `{ action, ... }`:
 * - `test` `{ flow }`: the flow's email with the code PRUEBA, to the signed-in admin's own address.
 * - `pause` / `resume`: every offer email stops / goes on (the safety counts start again at the resume).
 * - `lookup` `{ email }`: that address's latest answer, its source and date.
 * - `set_no` `{ email }`: records a "no" from the admin (the nightly sync takes it to Mailchimp and Mindbody).
 * - `campaign_code` `{ code, offerName, weekdays, validUntil, promotionId }`: the Arrocha code.
 */
export async function POST(request: NextRequest) {
  const denied = await denyUnlessFullAdmin()
  if (denied) return denied

  const body = await readBody(request)
  if (!body) return bad('Solicitud no válida')
  const action = body.action
  if (!['test', 'pause', 'resume', 'lookup', 'set_no', 'campaign_code'].includes(String(action))) {
    return bad('Acción desconocida')
  }

  const db = service()
  try {
    const settings = await readSettingsIfMigrated(db)
    if (settings === 'not migrated') return notMigrated()

    switch (action) {
      case 'test':
        return await sendTest(settings, body.flow)
      case 'pause':
        await writeGlobal(db, { paused: true, pausedReason: PAUSED_BY_ADMIN })
        console.info('[mailer] admin: offer emails paused')
        return NextResponse.json({ ok: true })
      case 'resume':
        await writeGlobal(db, { paused: false, pausedReason: null, resumedAt: new Date().toISOString() })
        console.info('[mailer] admin: offer emails resumed')
        return NextResponse.json({ ok: true })
      case 'lookup': {
        const email = normalizeEmail(typeof body.email === 'string' ? body.email : null)
        if (!email) return bad('Ese correo no es válido')
        const latest = (await latestConsentRows(db, [email])).get(email)
        return NextResponse.json(latest ? { found: true, status: latest.status, source: latest.source, at: latest.at } : { found: false })
      }
      case 'set_no': {
        const email = normalizeEmail(typeof body.email === 'string' ? body.email : null)
        if (!email) return bad('Ese correo no es válido')
        await recordConsent(db, { email, clientId: null, status: 'no', source: 'admin' })
        console.info('[mailer] admin: a "no" recorded')
        return NextResponse.json({ ok: true })
      }
      default:
        return await createCampaignCode(db, body)
    }
  } catch (e) {
    console.error(`[mailer] admin ${String(action)} failed: ${noAddress(e instanceof Error ? e.message : String(e))}`)
    return bad('No se pudo completar. Inténtalo de nuevo.', 500)
  }
}
