import { NextRequest, NextResponse } from 'next/server'
import { ordersAdminClient } from '@/lib/orders/pipeline'
import { sessionClientId } from '@/lib/portal/ownClient'
import { internalAuthHeaders } from '@/lib/booking/internalAuth'
import { BOOKABLE_LOCATION_IDS } from '@/lib/booking/qualifiedStaff'
import {
  checkRateLimit,
  getClientIdentifier,
  createRateLimitHeaders,
  RATE_LIMIT_BOOKING,
} from '@/lib/booking/rate-limit'
import { paymentChoices } from '@/lib/bookingPanel/paymentChoices'
import { isPromoBookableOnline } from '@/lib/promotions/quantities'
import { normalizeWeekdays } from '@/lib/promotions/visibility'
import { dayAllowed } from '@/lib/bookingPanel/dates'
import { FEATURES, SITE_URL } from '@/lib/nav'
import { companionNameOk, isCouplesLength, type CouplesLength } from '@/lib/booking/couples'
import { couplesTreatmentIds } from '@/lib/booking/couplesSettings'
import { getAddons, getServices } from '@/lib/booking/mindbody'
import { checkOffer, linkOnlyRefusalText, markOfferUsed, type LinkOnlyRefusal, type OfferRefusal } from '@/lib/mailer/offers'
import { hasEarlierVisit } from '@/lib/mailer/earlierVisit'
import { sanitizeOfferCode } from '@/lib/bookingPanel/reservarParams'
import { noteOffer } from '@/lib/booking/notes'

export const dynamic = 'force-dynamic'

interface ReserveService { sessionTypeId: number; name?: string; duration?: number }
interface ReserveBody {
  locationId: number
  locationName?: string
  services: ReserveService[]
  staffId?: number
  staffRequested?: boolean
  startDateTime: string
  promotion?: { id: string }
  giftCode?: string
  /** An offer code from an email (`?oferta=`); read with sanitizeOfferCode, a malformed one is ignored. */
  offerCode?: string
}

/** Panama local time, no zone: the way the panel and the old widget send it. */
const START_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parseBody(raw: unknown): ReserveBody | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as Record<string, unknown>
  if (typeof b.locationId !== 'number' || !(BOOKABLE_LOCATION_IDS as readonly number[]).includes(b.locationId)) return null
  if (!Array.isArray(b.services) || b.services.length === 0) return null
  if (!b.services.every((s) => s && typeof s === 'object' && typeof (s as ReserveService).sessionTypeId === 'number')) return null
  if (typeof b.startDateTime !== 'string' || !START_RE.test(b.startDateTime)) return null
  if (b.promotion !== undefined && !(b.promotion && typeof (b.promotion as { id?: unknown }).id === 'string')) return null
  return b as unknown as ReserveBody
}

/**
 * The appointment's length: its services' minutes added up, as the old widget
 * and the panel's reschedule send it. Without it the book route's WhatsApp
 * confirmation said "60 min" and the bookings row had no length. A service
 * without minutes adds nothing (the book route refuses it with its own line).
 */
function totalMinutes(services: ReserveService[]): number | undefined {
  const sum = services.reduce(
    (total, s) => total + (typeof s.duration === 'number' && Number.isFinite(s.duration) && s.duration > 0 ? s.duration : 0),
    0,
  )
  return sum > 0 ? sum : undefined
}

/**
 * What became of an email's offer code, in the answer when one was sent:
 * `applied` when the booking request carried its note; else why not
 * (`unavailable`: it could not be checked, so the booking went without it).
 */
type EmailOfferAnswer = { applied: true } | { applied: false; reason: OfferRefusal | 'unavailable' }

/** A treatment of a booking for two, as the server's own catalogue names and times it. */
interface CouplesService { sessionTypeId: number; name: string; duration: CouplesLength }
/** A booking for two that passed every check: what the booking route is sent. */
interface CouplesBooking {
  mine: CouplesService
  /** The booker's add-on, after the treatment; lengths are the add-on's own (any, never 60/90). */
  mineAddon?: CouplesAddon
  companionName: string
  companion: CouplesService
  companionAddon?: CouplesAddon
}
/** An add-on of a booking for two, as the server's own add-on catalogue names and times it. */
interface CouplesAddon { sessionTypeId: number; name: string; duration: number }

/**
 * A booking for two (spec 2026-12-09 couples §8.3), checked in this order on
 * the server's own data, never on the caller's names, lengths or therapist:
 * the body's shape, the companion's name, both treatments ticked "Disponible
 * en pareja", both sold at this spa with the same 60 or 90 minutes. Answers
 * the booking to send, or the refusal to give. Nothing here is logged with
 * the companion's name in it.
 */
async function checkCouples(raw: unknown, body: ReserveBody): Promise<CouplesBooking | NextResponse> {
  const invalid = () => NextResponse.json({ error: 'couples_invalid' }, { status: 400 })
  const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  const companionService = c?.companionService && typeof c.companionService === 'object'
    ? (c.companionService as Record<string, unknown>)
    : null
  const companionId = companionService?.sessionTypeId
  if (
    typeof companionId !== 'number' || !Number.isInteger(companionId) || companionId <= 0 ||
    body.services.length < 1 || body.services.length > 2 || body.promotion !== undefined
  ) return invalid()
  const mineId = body.services[0].sessionTypeId
  // The companion's add-on is there exactly when the booker has one.
  const mineAddonRaw = body.services[1]
  const companionAddonRaw = c?.companionAddon
  if ((mineAddonRaw !== undefined) !== (companionAddonRaw !== undefined)) return invalid()
  let companionAddonId: number | undefined
  if (companionAddonRaw !== undefined) {
    const id = companionAddonRaw && typeof companionAddonRaw === 'object'
      ? (companionAddonRaw as Record<string, unknown>).sessionTypeId
      : undefined
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return invalid()
    companionAddonId = id
  }

  const companionName = companionNameOk(c?.companionName)
  if (!companionName) return NextResponse.json({ error: 'companion_name' }, { status: 400 })

  let ticked: number[]
  let catalogue: Array<{ Id: number; Name: string; Duration: number }>
  let addons: Array<{ Id: number; Name: string; Duration: number }> = []
  try {
    // Before the migration the ticked list is empty: every booking for two is refused.
    ticked = await couplesTreatmentIds(ordersAdminClient())
    if (!ticked.includes(mineId) || !ticked.includes(companionId)) return invalid()
    catalogue = await getServices(body.locationId)
    if (!Array.isArray(catalogue)) throw new Error('the catalogue is not a list')
    if (companionAddonId !== undefined) {
      addons = await getAddons(body.locationId)
      if (!Array.isArray(addons)) throw new Error('the add-on catalogue is not a list')
    }
  } catch (err) {
    console.error('Reserve: could not check the treatments for two:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No pudimos verificar los tratamientos. Intenta de nuevo.' }, { status: 500 })
  }
  const mine = catalogue.find((s) => s.Id === mineId)
  const theirs = catalogue.find((s) => s.Id === companionId)
  if (!mine || !theirs || mine.Duration !== theirs.Duration || !isCouplesLength(mine.Duration)) return invalid()
  // The bag showed a length for each person: a catalogue that moved since (60 to 90 or back) is refused,
  // never booked at a length the client did not see. A length not sent is not compared.
  const shownMine = body.services[0].duration
  const shownTheirs = companionService?.duration
  if (typeof shownMine === 'number' && shownMine !== mine.Duration) return invalid()
  if (typeof shownTheirs === 'number' && shownTheirs !== theirs.Duration) return invalid()
  const duration = mine.Duration
  const result: CouplesBooking = {
    mine: { sessionTypeId: mineId, name: mine.Name, duration },
    companionName,
    companion: { sessionTypeId: companionId, name: theirs.Name, duration },
  }
  if (companionAddonId !== undefined) {
    // Both add-ons are in the spa's add-on catalogue (never a treatment), with one and the same length,
    // and the lengths the bag showed are the catalogue's (a length not sent is not compared).
    const mineAddonId = mineAddonRaw.sessionTypeId
    const isTreatment = (id: number) => catalogue.some((s) => s.Id === id)
    const mineAddon = addons.find((a) => a.Id === mineAddonId)
    const theirAddon = addons.find((a) => a.Id === companionAddonId)
    if (
      !mineAddon || !theirAddon || isTreatment(mineAddonId) || isTreatment(companionAddonId) ||
      !(mineAddon.Duration > 0) || mineAddon.Duration !== theirAddon.Duration
    ) return invalid()
    const shownMineAddon = mineAddonRaw.duration
    const shownTheirAddon = (companionAddonRaw as Record<string, unknown>).duration
    if (typeof shownMineAddon === 'number' && shownMineAddon !== mineAddon.Duration) return invalid()
    if (typeof shownTheirAddon === 'number' && shownTheirAddon !== theirAddon.Duration) return invalid()
    result.mineAddon = { sessionTypeId: mineAddonId, name: mineAddon.Name, duration: mineAddon.Duration }
    result.companionAddon = { sessionTypeId: companionAddonId, name: theirAddon.Name, duration: theirAddon.Duration }
  }
  return result
}

/**
 * POST /api/checkout/reserve — book an appointment to be paid at the spa.
 * Applies the checkout rules (a peak day or a switched-off spa payment refuses
 * with 409 and a reason), then books through /api/mindbody/book for the
 * signed-in client, with the site's own credential. The book route's answer
 * and status come back unchanged, except its 401 (see below).
 * Only the booking panel calls it: with the panel off it does not exist.
 */
export async function POST(request: NextRequest) {
  if (!FEATURES.bookingPanel) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // The same limit per address the book route keeps for a browser (which this
  // route's own call to it, carrying the site's credential, is not counted in).
  const rateLimit = checkRateLimit(`reserve:${getClientIdentifier(request)}`, RATE_LIMIT_BOOKING)
  if (!rateLimit.success) {
    return NextResponse.json(
      { error: 'Demasiadas solicitudes. Por favor espera unos minutos.' },
      { status: 429, headers: createRateLimitHeaders(rateLimit) },
    )
  }

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })
  }
  const body = parseBody(raw)
  if (!body) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })

  let clientId: number | null
  try {
    clientId = await sessionClientId()
  } catch (err) {
    console.error('Reserve: could not read the linked client:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Error al obtener perfil' }, { status: 500 })
  }
  if (clientId === null) {
    return NextResponse.json({ error: 'Se requiere iniciar sesión para reservar', signIn: true }, { status: 401 })
  }

  // ---- A booking for two: only when the body has `couples`. Checked whole
  // here, before anything else is read or booked; a single booking never
  // enters this block.
  let couples: CouplesBooking | null = null
  if ((raw as Record<string, unknown>).couples !== undefined) {
    const checked = await checkCouples((raw as Record<string, unknown>).couples, body)
    if (checked instanceof NextResponse) return checked
    couples = checked
  }

  // A promotion is loaded here, never taken on the caller's word: it skips the
  // peak rule, so a claimed one must be real, current, bookable online, on one
  // of its allowed days and fully present among the requested services.
  let promotionName: string | undefined
  let promoServiceIds: number[] | undefined
  // A link-only promotion (`hidden`, reached only from an email's link) is
  // booked only with its own email's code: checked below, before booking.
  let linkOnlyPromotionId: string | null = null
  if (body.promotion) {
    // A promotion's id is a uuid: anything else is no promotion (and the
    // database would answer it with a cast error, not "none").
    if (!UUID_RE.test(body.promotion.id)) return NextResponse.json({ error: 'promotion_invalid' }, { status: 400 })
    const { data: promo, error: promoError } = await ordersAdminClient()
      .from('promotions')
      .select('*')
      .eq('id', body.promotion.id)
      .eq('is_active', true)
      .maybeSingle()
    if (promoError) {
      console.error('Reserve: could not read the promotion:', promoError.message)
      return NextResponse.json({ error: 'No pudimos verificar la promoción. Intenta de nuevo.' }, { status: 500 })
    }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' })
    const ids = ((promo?.mindbody_service_ids ?? []) as unknown[]).map(Number)
    const requested = new Set(body.services.map((s) => s.sessionTypeId))
    const valid =
      !!promo &&
      !(promo.valid_until && promo.valid_until < today) &&
      !(promo.valid_from && promo.valid_from > today) &&
      isPromoBookableOnline(promo) &&
      // Its allowed days (a link-only offer, Monday to Thursday), on the
      // appointment's Panama date. select('*'): absent before 20261212_mailer.sql, any day.
      dayAllowed(body.startDateTime.slice(0, 10), normalizeWeekdays(promo.weekdays)) &&
      ids.length > 0 &&
      ids.every((id) => Number.isFinite(id) && requested.has(id))
    if (!valid) return NextResponse.json({ error: 'promotion_invalid' }, { status: 400 })
    promotionName = promo.title_es
    promoServiceIds = ids
    // select('*'): absent before 20261212_mailer.sql, so every promotion books as before.
    if (promo.hidden === true) linkOnlyPromotionId = String(promo.id ?? body.promotion.id)
  }

  // Same columns and defaults as GET /api/checkout/config. A settings read that
  // fails must not let a refused booking through: nothing is booked.
  const { data: settings, error: settingsError } = await ordersAdminClient()
    .from('checkout_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle()
  if (settingsError) {
    console.error('Reserve: could not read the checkout settings:', settingsError.message)
    return NextResponse.json({ error: 'No pudimos verificar las opciones de pago. Intenta de nuevo.' }, { status: 500 })
  }

  const choices = paymentChoices({
    checkoutEnabled: !!settings?.checkout_enabled,
    servicesEnabled: settings?.services_enabled === true,
    allowPayAtSpa: settings?.allow_pay_at_spa ?? true,
    peakPrepayRequired: settings?.peak_prepay_required ?? false,
    peakDays: settings?.peak_days ?? [5, 6, 0],
    appointmentDate: body.startDateTime.slice(0, 10),
    isPromotion: !!promotionName,
    // Two people side by side are always paid at the spa, whatever the day.
    isCouples: couples !== null,
  })
  if (!choices.spa) {
    return NextResponse.json(
      { error: 'Esta cita debe pagarse en línea.', reason: choices.reason },
      { status: 409 },
    )
  }

  // An offer code from an email (Review Focus 5): checked here for this client
  // and the appointment's day in Panama. When it holds, the booking carries its
  // note (the desk honours the offer from it); when it does not, or cannot be
  // checked, the booking is made without it. Never a reason to refuse one,
  // except for a link-only promotion (below).
  const offerCode = sanitizeOfferCode((raw as Record<string, unknown>).offerCode)
  let emailOffer: { name: string; code: string } | null = null
  let offerAnswer: EmailOfferAnswer | null = null
  // The promotion the code was made for, and the days of a code refused on its weekday.
  let offerPromotionId: string | null = null
  let offerWeekdays: number[] | undefined
  if (offerCode) {
    const client = clientId
    const appointmentDate = body.startDateTime.slice(0, 10)
    try {
      const check = await checkOffer(ordersAdminClient(), {
        code: offerCode,
        clientId: String(client),
        appointmentDate,
        hasEarlierVisit: () => hasEarlierVisit(client, appointmentDate),
      })
      // The note's offer as the book route will read it (noteOffer, shared): a
      // long name is cut, not dropped. An offer it cannot note (no name) is not
      // applied and its use is not kept.
      const note = check.ok ? noteOffer(check.offerName, check.code) : null
      if (note) {
        emailOffer = note
        offerAnswer = { applied: true }
        offerPromotionId = check.ok ? check.promotionId : null
      } else if (check.ok) {
        console.error('Reserve: the offer has no name to note; booking without it', { clientId: client, code: offerCode })
        offerAnswer = { applied: false, reason: 'unavailable' }
      } else {
        offerAnswer = { applied: false, reason: check.reason }
        offerWeekdays = check.weekdays
      }
    } catch {
      console.error('Reserve: the offer code could not be checked; booking without it', { clientId: client, code: offerCode })
      offerAnswer = { applied: false, reason: 'unavailable' }
    }
  }

  // A link-only promotion (the Arrocha link) is booked at its price only with
  // an offer code that checked ok for this client and day AND was made for
  // this promotion. No code, a refused one, one that could not be checked or
  // one made for something else: nothing is booked, and the client is told why.
  if (linkOnlyPromotionId) {
    let refusal: LinkOnlyRefusal | null = null
    if (!offerCode || !offerAnswer) refusal = 'needs_link'
    else if (!offerAnswer.applied) refusal = offerAnswer.reason
    else if (offerPromotionId !== linkOnlyPromotionId) refusal = 'needs_link'
    if (refusal) {
      console.info('Reserve: a link-only promotion without its own offer code; booked nothing', { clientId, reason: refusal })
      const weekdays = refusal === 'weekday' ? offerWeekdays : undefined
      return NextResponse.json(
        { error: linkOnlyRefusalText(refusal, false, weekdays), offerRefusal: refusal, ...(weekdays ? { weekdays } : {}) },
        { status: 409 },
      )
    }
  }

  // Name and phone are left out: the book route uses the Mindbody client's own.
  // No globalDiscountPercent: the online discount applies only to paying online.
  let res: Response
  try {
    res = await fetch(`${SITE_URL}/api/mindbody/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...internalAuthHeaders() },
      body: JSON.stringify(couples
        // For two: the catalogue's names and length, no therapist (the
        // booking route pairs two), never "requested".
        ? {
            clientId,
            locationId: body.locationId,
            locationName: body.locationName,
            startDateTime: body.startDateTime,
            giftCode: body.giftCode,
            services: couples.mineAddon ? [couples.mine, couples.mineAddon] : [couples.mine],
            staffRequested: false,
            totalDuration: couples.mine.duration + (couples.mineAddon?.duration ?? 0),
            couples: {
              companionName: couples.companionName,
              companionService: couples.companion,
              ...(couples.companionAddon ? { companionAddon: couples.companionAddon } : {}),
            },
            // The book route puts it on the booker's appointments only.
            ...(emailOffer ? { emailOffer } : {}),
          }
        : {
            clientId,
            locationId: body.locationId,
            locationName: body.locationName,
            services: body.services,
            staffId: body.staffId,
            staffRequested: body.staffRequested,
            startDateTime: body.startDateTime,
            totalDuration: totalMinutes(body.services),
            giftCode: body.giftCode,
            ...(promotionName ? { promotionName, promoServiceIds } : {}),
            ...(emailOffer ? { emailOffer } : {}),
          }),
    })
  } catch (err) {
    console.error('Reserve: the booking route could not be reached:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No pudimos completar la reserva. Intenta de nuevo.' }, { status: 502 })
  }
  // The visitor's session was checked above, so a 401 from the book route
  // means it did not take the site's own credential (CRON_SECRET missing or
  // different there). Passed on, it would send the visitor back to sign in,
  // again and again: it is the site's fault, said as such.
  if (res.status === 401) {
    console.error('Reserve: the booking route refused the site\'s own credential (401); check CRON_SECRET')
    return NextResponse.json({ error: 'No pudimos completar la reserva. Intenta de nuevo.' }, { status: 502 })
  }
  const data: unknown = await res.json().catch(() => ({ error: 'Respuesta inválida del servidor de reservas' }))

  // Booked with the offer: its one use for this client is kept, with the
  // booker's appointment (the first the book route lists, for one or for two).
  // A use that cannot be kept is logged; the booking stands and is answered.
  if (emailOffer && res.ok) {
    const first = (data as { appointments?: Array<{ Id?: unknown }> } | null)?.appointments?.[0]?.Id
    const appointmentId = typeof first === 'number' && Number.isSafeInteger(first) && first > 0 ? first : null
    try {
      await markOfferUsed(ordersAdminClient(), { code: emailOffer.code, clientId: String(clientId), appointmentId })
    } catch {
      console.error('Reserve: booked with the offer, but its use could not be kept', { clientId, code: emailOffer.code, appointmentId })
    }
  }

  const answer = offerAnswer && data && typeof data === 'object' && !Array.isArray(data)
    ? { ...(data as Record<string, unknown>), emailOffer: offerAnswer }
    : data
  return NextResponse.json(answer, { status: res.status })
}
