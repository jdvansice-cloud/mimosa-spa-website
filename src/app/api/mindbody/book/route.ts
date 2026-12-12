import { NextRequest, NextResponse } from 'next/server'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { addMultipleAppointments, getClientWithCustomFields, updateClient, removeAppointment, getSessionTypes } from '@/lib/booking/mindbody'
import { sendBookingConfirmation, sendBookingChange, isWatiConfigured } from '@/lib/booking/wati'
import { sendEmail, isEmailConfigured } from '@/lib/email/resend'
import { bookingConfirmationEmail } from '@/lib/email/templates/booking'
import {
  validateRequired,
  sanitizeError,
  isDateTimeInPastForPanama,
  PROGRAM_IDS
} from '@/lib/booking/constants'
import {
  checkRateLimit,
  getClientIdentifier,
  createRateLimitHeaders,
  RATE_LIMIT_BOOKING
} from '@/lib/booking/rate-limit'
import { buildAppointmentNotes, noteOffer } from '@/lib/booking/notes'
import { sanitizeGiftCode } from '@/lib/giftshop/giftCode'
import { isInternalRequest } from '@/lib/booking/internalAuth'
import { rescheduleTarget, type RescheduleTarget } from '@/lib/booking/rescheduleTarget'
import { sessionClientId } from '@/lib/portal/ownClient'
import { getQualifiedStaff } from '@/lib/booking/qualifiedStaff'
import { bookCouple, type CoupleBookingResult } from '@/lib/booking/bookCouple'
import { couplesServicesText, couplesPersonLines } from '@/lib/booking/couplesText'
import { companionNameOk, isCouplesLength, type Seat } from '@/lib/booking/couples'
import { isLinkOnlyPromotionTitle } from '@/lib/promotions/linkOnly'
import { linkOnlyRefusalText } from '@/lib/mailer/offers'

// Made when used, never at build time; one per use, as ordersAdminClient()
// does (the service-role client keeps nothing between requests).
function getSupabaseAdmin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

// Service type from request body
interface BookingService {
  sessionTypeId: number
  duration: number
  name?: string
}

/** How the route answers a replacement it does not honour (see rescheduleTarget). */
const REPLACEMENT_REFUSED: Record<Extract<RescheduleTarget, { ok: false }>['reason'], { status: number; error: string }> = {
  not_found: { status: 404, error: 'No encontramos la cita que quieres cambiar.' },
  not_yours: { status: 403, error: 'Esta cita no se puede cambiar aquí.' },
  paid: { status: 403, error: 'Para cambiar una cita pagada, escríbenos por WhatsApp' },
  started: { status: 409, error: 'Esta cita ya comenzó y no se puede cambiar.' },
}

// Errors worth retrying with a DIFFERENT therapist. Two distinct causes,
// same remedy:
//  - the slot was taken between the customer seeing it and confirming
//    (InvalidBookingTime / "already booked");
//  - the auto-assigned therapist is free but isn't configured to perform
//    this service ("does not have availability configured"). Availability
//    is derived from schedule blocks, which don't know which services a
//    therapist offers, so "Cualquier disponible" can land on someone who
//    can't do it. Retrying another candidate is exactly the fix.
const isRetryableStaffError = (msg: string | undefined) => {
  if (!msg) return false
  const m = msg.toLowerCase()
  return (
    msg.includes('InvalidBookingTime') ||
    m.includes('already booked') ||
    m.includes('does not have availability configured') ||
    m.includes('staff member does not have')
  )
}

/** One service of a booking for two: a treatment or an add-on. */
interface CouplesService { sessionTypeId: number; name: string; duration: number }

/** A booking for two as the reserve route sends it (couples spec 2026-12-09 §8.3–8.4; add-ons spec 2026-12-10 §8.3). */
interface CouplesRequest {
  /** The booker's treatment: the request's first service. */
  mine: CouplesService
  /** The booker's add-on: the request's second service, when there is one. */
  mineAddon?: CouplesService
  companionName: string
  companionService: CouplesService
  /** Present exactly when `mineAddon` is. */
  companionAddon?: CouplesService
}

function readService(raw: unknown): CouplesService | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { sessionTypeId, name, duration } = raw as Record<string, unknown>
  if (typeof sessionTypeId !== 'number' || !Number.isSafeInteger(sessionTypeId) || sessionTypeId <= 0) return null
  if (typeof name !== 'string' || !name.trim()) return null
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return null
  return { sessionTypeId, name, duration }
}

/**
 * The body's `couples` and its one or two services (the booker's treatment,
 * then the booker's add-on), checked again here though the reserve route
 * checked both against the catalogue: the companion's name (cleaned as the
 * reserve route cleans it), the companion's treatment, both treatments the
 * same 60 or 90 minutes (the guard is on the treatment, never on the total),
 * the add-ons present for both or neither, of one positive length and never a
 * treatment's id, and a total length, when sent, of treatment plus add-on
 * (the free-therapist lookup is asked with it, never the sum of both people).
 * null when any of it is not so.
 */
function readCouples(raw: unknown, services: unknown, totalDuration: unknown): CouplesRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const c = raw as Record<string, unknown>
  const companionName = companionNameOk(c.companionName)
  if (!companionName) return null
  const theirs = readService(c.companionService)
  if (!theirs || !isCouplesLength(theirs.duration)) return null
  if (!Array.isArray(services) || services.length < 1 || services.length > 2) return null
  const mine = readService(services[0])
  if (!mine || mine.duration !== theirs.duration) return null
  const withAddons = services.length === 2
  if (withAddons !== (c.companionAddon !== undefined && c.companionAddon !== null)) return null
  let mineAddon: CouplesService | undefined
  let companionAddon: CouplesService | undefined
  if (withAddons) {
    const m = readService(services[1])
    const t = readService(c.companionAddon)
    if (!m || !t || m.duration !== t.duration) return null
    const treatmentIds = [mine.sessionTypeId, theirs.sessionTypeId]
    if (treatmentIds.includes(m.sessionTypeId) || treatmentIds.includes(t.sessionTypeId)) return null
    mineAddon = m
    companionAddon = t
  }
  const expected = mine.duration + (mineAddon?.duration ?? 0)
  if (totalDuration && Number(totalDuration) !== expected) return null
  return { mine, mineAddon, companionName, companionService: theirs, companionAddon }
}

/** An email's offer as the note names it: the reserve route checked the code before sending it. */
interface EmailOfferNote { name: string; code: string }

/**
 * The body's `emailOffer`, honoured only on the site's own call (the caller
 * passes it only then), read by noteOffer as the reserve route read it (a long
 * name is cut, never dropped). null for a shape that is not an offer: the
 * booking is then made without it, never refused for it.
 */
function readEmailOffer(raw: unknown): EmailOfferNote | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { name, code } = raw as Record<string, unknown>
  return noteOffer(name, code)
}

/** The start as the bookings table keeps it (Panama's offset added when missing) and as the messages say it. */
function panamaStart(startDateTime: string): { stored: string; date: string; time: string } {
  const hasOffset = /[Z]$/.test(startDateTime) || /[+-]\d{2}:\d{2}$/.test(startDateTime)
  const stored = hasOffset ? startDateTime : `${startDateTime}-05:00`
  const at = new Date(stored)
  return {
    stored,
    date: at.toLocaleDateString('es-PA', { timeZone: 'America/Panama', day: 'numeric', month: 'long', year: 'numeric' }),
    time: at.toLocaleTimeString('es-PA', { timeZone: 'America/Panama', hour: 'numeric', minute: '2-digit', hour12: true }),
  }
}

interface ForTwo {
  couples: CouplesRequest
  /** The Mindbody client, as checked by the route (a number). */
  clientId: number
  mindbodyClient: { Id: string; FirstName?: string | null; Email?: string | null }
  clientName: string | undefined
  clientPhone: string | undefined
  locationId: number
  locationName: string | undefined
  startDateTime: string
  giftCode: string | null
  /** An email's offer: on the booker's appointments only, never the companion's. */
  emailOffer: EmailOfferNote | null
  pricing: { subtotalBeforeTax: unknown; taxAmount: unknown; totalWithTax: unknown }
  /** The route's fresh lookup of the therapists free at that start for the length. */
  freeStaff: () => Promise<number[]>
}

/**
 * A booking for two, for the site's own call (couples spec §8.4): both
 * appointments or neither (bookCouple), then one bookings row the site
 * recognises as a pair (sitePairIds: an MIM- number, is_couples, a seat on
 * each service) and one confirmation. The companion's name goes only into the
 * two Mindbody notes and the booker's WhatsApp: never into a bookings column,
 * never into the log.
 */
async function bookForTwo(t: ForTwo): Promise<NextResponse> {
  const { couples, clientId, mindbodyClient } = t
  const { mine, mineAddon, companionService: theirs, companionAddon } = couples
  /** Treatment plus add-on: what the row keeps as its length. */
  const length = theirs.duration + (mineAddon?.duration ?? 0)
  const appointmentsAsked = mineAddon ? 4 : 2
  const bookerFirstName = mindbodyClient.FirstName ?? ''
  const noteFor = (seat: Seat) =>
    buildAppointmentNotes({
      isPromoService: false,
      giftCode: t.giftCode,
      emailOffer: seat === 'booker' ? t.emailOffer : null,
      couples: { seat, companionName: couples.companionName, bookerFirstName },
    })

  let outcome: CoupleBookingResult
  try {
    outcome = await bookCouple(
      {
        clientId: mindbodyClient.Id,
        locationId: t.locationId,
        // The start a single booking hands Mindbody for the same request.
        startDateTime: new Date(t.startDateTime).toISOString().replace(/\.\d{3}Z$/, ''),
        mine: { sessionTypeId: mine.sessionTypeId, duration: mine.duration, ...(mineAddon ? { addon: { sessionTypeId: mineAddon.sessionTypeId } } : {}) },
        companion: { sessionTypeId: theirs.sessionTypeId, duration: theirs.duration, ...(companionAddon ? { addon: { sessionTypeId: companionAddon.sessionTypeId } } : {}) },
        notes: { booker: noteFor('booker'), companion: noteFor('companion') },
      },
      {
        freeStaff: t.freeStaff,
        qualified: async (ids) => (await getQualifiedStaff(t.locationId, ids)).map((s) => ({ id: s.id, name: s.name })),
        add: async (a) => {
          const r = await addMultipleAppointments([a])
          return r.success ? { success: true, appointment: r.appointments[0] } : { success: false, error: r.error }
        },
        remove: removeAppointment,
        retryable: isRetryableStaffError,
      }
    )
  } catch (err) {
    // Only the lookups of who is free or able throw, before anything is booked.
    console.error('Couples booking: the team could not be checked:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No pudimos verificar el equipo. Intenta de nuevo.' }, { status: 500 })
  }

  const when = panamaStart(t.startDateTime)
  /** Each person's treatment then add-on, each with its seat (the pair marker) and, once booked, its therapist's name. */
  const rowServices = (therapists?: { booker: string | null; companion: string | null }) => {
    const entry = (service: CouplesService, seat: Seat, isAddon: boolean) => ({
      sessionTypeId: service.sessionTypeId, name: service.name, duration: service.duration, seat,
      ...(isAddon ? { isAddon: true as const } : {}),
      ...(therapists ? { therapistName: therapists[seat] } : {}),
    })
    return [
      entry(mine, 'booker', false),
      ...(mineAddon ? [entry(mineAddon, 'booker', true)] : []),
      entry(theirs, 'companion', false),
      ...(companionAddon ? [entry(companionAddon, 'companion', true)] : []),
    ]
  }
  const pricing = {
    subtotal_before_tax: t.pricing.subtotalBeforeTax || null,
    tax_amount: t.pricing.taxAmount || null,
    total_with_tax: t.pricing.totalWithTax || null,
  }

  if (!outcome.ok) {
    if (outcome.reason === 'unavailable') {
      console.warn('Couples booking: no two therapists took that time', { clientId, error: outcome.error })
      return NextResponse.json(
        { error: 'Ese horario ya no está disponible para dos. Elige otro horario.', timeUnavailable: true },
        { status: 409 }
      )
    }
    const leftover = outcome.leftoverAppointmentIds ?? []
    // Never silent: each stays in Mindbody until the desk removes it.
    for (const appointmentId of leftover) {
      console.error('Couples booking: an appointment could not be removed', { appointmentId, clientId })
    }
    console.error('Couples booking failed:', outcome.error)
    // The failed-attempt row, as for a single booking, with the appointment left over if any.
    try {
      const { error: insertError } = await getSupabaseAdmin().from('bookings').insert({
        confirmation_number: `FAIL-${Date.now().toString(36).toUpperCase()}`,
        status: 'failed',
        mindbody_client_id: clientId,
        client_name: t.clientName || null,
        client_phone: t.clientPhone || null,
        client_email: mindbodyClient.Email || null,
        location_id: t.locationId,
        location_name: t.locationName || null,
        staff_id: null,
        therapist_name: null,
        staff_requested: false,
        appointment_start: when.stored,
        services: rowServices(),
        total_duration: length,
        mindbody_appointment_ids: leftover,
        promotion_name: null,
        total_requested: appointmentsAsked,
        total_booked: leftover.length,
        ...pricing,
        whatsapp_sent: false,
        failure_reason: outcome.error ?? null,
        is_couples: true,
      })
      if (insertError) {
        console.error('Error saving failed couples booking to Supabase:', { code: insertError.code, message: insertError.message })
      }
    } catch (supabaseError) {
      console.error('Error saving failed couples booking to Supabase:', supabaseError instanceof Error ? supabaseError.message : 'unknown')
    }
    return NextResponse.json(
      {
        error: 'El horario seleccionado no está disponible para todos los servicios. Por favor elige otro horario.',
        timeUnavailable: true,
      },
      { status: 409 }
    )
  }

  const { booker, companion } = outcome
  const mineNames = [mine.name, ...(mineAddon ? [mineAddon.name] : [])]
  const theirNames = [theirs.name, ...(companionAddon ? [companionAddon.name] : [])]
  const appointmentIds = [...booker.appointmentIds, ...companion.appointmentIds]
  const confirmationNumber = `MIM-${Date.now().toString(36).toUpperCase()}`

  // One confirmation, to the booker. The therapists were assigned, not chosen.
  let whatsappSent = false
  if (isWatiConfigured() && t.clientPhone && t.clientName) {
    try {
      const watiResult = await sendBookingConfirmation({
        clientName: t.clientName,
        clientPhone: t.clientPhone,
        locationName: t.locationName || 'Mimosa Spa Retreat',
        date: when.date,
        time: when.time,
        services: [couplesServicesText(couples.companionName, mineNames, theirNames)],
        totalDuration: length,
        therapistName: 'Por asignar',
      }, { secret: true, mask: [couples.companionName] }) // WATI's error text may repeat the name: kept out of the log
      whatsappSent = watiResult.result
      if (!watiResult.result) console.warn('WhatsApp confirmation failed for a couples booking:', { clientId })
    } catch {
      console.error('Error sending WhatsApp confirmation for a couples booking:', { clientId })
    }
  }

  // Email fallback, as for a single booking, in its couples form.
  if (!whatsappSent && isEmailConfigured() && mindbodyClient.Email) {
    try {
      const mail = bookingConfirmationEmail({
        clientName: t.clientName || mindbodyClient.FirstName || 'Cliente',
        locationName: t.locationName || 'Mimosa Spa Retreat',
        date: when.date,
        time: when.time,
        services: couplesPersonLines(mineNames, theirNames),
        isCouples: true,
      })
      const emailResult = await sendEmail({ to: mindbodyClient.Email, ...mail, kind: 'booking' })
      console.log('Confirmation email fallback:', emailResult.ok ? 'sent' : emailResult.error)
    } catch (emailErr) {
      console.error('Confirmation email fallback failed:', emailErr)
    }
  }

  // Save the booking (never blocks the answer: both appointments are made).
  try {
    const { error: insertError } = await getSupabaseAdmin().from('bookings').insert({
      confirmation_number: confirmationNumber,
      status: 'confirmed',
      mindbody_client_id: clientId,
      client_name: t.clientName || null,
      client_phone: t.clientPhone || null,
      client_email: mindbodyClient.Email || null,
      location_id: t.locationId,
      location_name: t.locationName || null,
      staff_id: booker.staffId,
      therapist_name: booker.staffName,
      staff_requested: false,
      appointment_start: when.stored,
      services: rowServices({ booker: booker.staffName, companion: companion.staffName }),
      total_duration: length,
      mindbody_appointment_ids: appointmentIds,
      promotion_name: null,
      total_requested: appointmentsAsked,
      total_booked: appointmentIds.length,
      ...pricing,
      whatsapp_sent: whatsappSent,
      is_couples: true,
    })
    if (insertError) {
      console.error('Failed to save couples booking to Supabase:', {
        code: insertError.code,
        message: insertError.message,
        appointmentIds,
      })
    }
  } catch (supabaseError) {
    console.error('Error saving couples booking to Supabase:', supabaseError instanceof Error ? supabaseError.message : 'unknown')
  }

  return NextResponse.json({
    success: true,
    confirmationNumber,
    appointments: [
      ...booker.appointmentIds.map((Id) => ({ Id, StaffId: booker.staffId })),
      ...companion.appointmentIds.map((Id) => ({ Id, StaffId: companion.staffId })),
    ],
    totalBooked: appointmentIds.length,
    totalRequested: appointmentsAsked,
    whatsappSent,
    replaced: false,
    message: 'Todos los servicios reservados exitosamente',
  })
}

// POST /api/mindbody/book
export async function POST(request: NextRequest) {
  // A call from the site's own server (the pay-at-the-spa reserve route, a
  // paid order) carries its credential and comes from the server's own
  // address: counted per address, every such booking shared one bucket of
  // five a minute. Browsers are limited per address, first, as always.
  const internal = isInternalRequest(request)
  if (!internal) {
    const clientId_rl = getClientIdentifier(request)
    const rateLimitResult = checkRateLimit(`book:${clientId_rl}`, RATE_LIMIT_BOOKING)

    if (!rateLimitResult.success) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes. Por favor espera unos minutos.' },
        {
          status: 429,
          headers: createRateLimitHeaders(rateLimitResult)
        }
      )
    }
  }

  try {
    const body = await request.json()
    const {
      clientId: bodyClientId,
      locationId,
      services, // Array of { sessionTypeId, duration, name }
      staffId,
      startDateTime, // ISO string
      notes,
      giftCode,
      promotionName,
      promoServiceIds,
      globalDiscountPercent,
      // Client info for WhatsApp notification (when left out, the client's own in Mindbody)
      clientName: bodyClientName,
      clientPhone: bodyClientPhone,
      locationName,
      therapistName,
      totalDuration,
      staffRequested, // true when user chose a specific therapist
      // Pricing info for Supabase record
      subtotalBeforeTax,
      taxAmount,
      totalWithTax,
      // Appointment replacement: cancel this Mindbody appointment ID after success
      replaceAppointmentId,
    } = body

    const giftCodeNote = sanitizeGiftCode(giftCode)
    // An email's offer is noted only on the site's own call (the reserve route
    // checked the code for this client and day), exactly as `couples` is
    // honoured only there. From a browser it is ignored, not refused.
    const emailOffer = internal ? readEmailOffer(body.emailOffer) : null

    // A booking for two (couples spec §8.4) is honoured only on the site's own
    // call, the reserve route, which checked it against the catalogue; never
    // from a browser and never as a replacement. Refused before the session or
    // Mindbody is asked anything.
    let couples: CouplesRequest | null = null
    if (body.couples !== undefined) {
      if (!internal) {
        return NextResponse.json({ error: 'Una cita en pareja se reserva desde el sitio.' }, { status: 400 })
      }
      if (replaceAppointmentId !== undefined && replaceAppointmentId !== null && replaceAppointmentId !== '') {
        return NextResponse.json({ error: 'Para cambiar una cita en pareja, escríbenos por WhatsApp' }, { status: 400 })
      }
      couples = readCouples(body.couples, services, totalDuration)
      if (!couples) {
        return NextResponse.json({ error: 'Cita en pareja inválida' }, { status: 400 })
      }
    }

    // Who the booking is for. A browser books for the client its session is
    // linked to, whatever the body says; only the site's own server (a paid
    // order, booked for the client /api/checkout took from the session) names
    // the client in the body. Nothing is asked of Mindbody before this.
    let clientId: unknown = bodyClientId
    if (!internal) {
      try {
        clientId = await sessionClientId()
      } catch (err) {
        console.error('Booking: could not read the linked client:', err instanceof Error ? err.message : err)
        return NextResponse.json({ error: 'Error al obtener perfil' }, { status: 500 })
      }
      if (clientId === null) {
        return NextResponse.json({ error: 'Se requiere iniciar sesión para reservar' }, { status: 401 })
      }
    }

    // Validate required fields
    const validation = validateRequired(
      { clientId, locationId, services, startDateTime },
      ['clientId', 'locationId', 'services', 'startDateTime']
    )

    if (!validation.valid) {
      return NextResponse.json(
        {
          error: 'Faltan campos requeridos',
          details: `Campos faltantes: ${validation.missing.join(', ')}`
        },
        { status: 400 }
      )
    }

    // CRITICAL: Validate Mindbody client ID is a valid number
    // This prevents bookings without a proper Mindbody client record
    if (!clientId || typeof clientId !== 'number' || clientId <= 0 || !Number.isInteger(clientId)) {
      console.error('Invalid Mindbody client ID:', clientId, typeof clientId)
      return NextResponse.json(
        {
          error: 'ID de cliente Mindbody inválido',
          details: 'Se requiere un ID de cliente válido de Mindbody para crear la reserva. Por favor inicia sesión nuevamente.'
        },
        { status: 400 }
      )
    }

    // A link-only promotion (an email's link) is booked only through the
    // reserve route, which checks its code first. A browser names a promotion
    // by its title alone and carries no checked code: refused, before Mindbody
    // is asked anything. Before the mailer's migration nothing is link-only.
    if (!internal && typeof promotionName === 'string' && promotionName.trim()) {
      let linkOnly: boolean
      try {
        linkOnly = await isLinkOnlyPromotionTitle(getSupabaseAdmin(), promotionName)
      } catch (err) {
        console.error('Booking: could not check the promotion:', err instanceof Error ? err.message : err)
        return NextResponse.json({ error: 'No pudimos verificar la promoción. Intenta de nuevo.' }, { status: 500 })
      }
      if (linkOnly) {
        console.info('Booking: a link-only promotion named by a browser; booked nothing', { clientId })
        return NextResponse.json(
          { error: linkOnlyRefusalText('needs_link', false), offerRefusal: 'needs_link' },
          { status: 409 }
        )
      }
    }

    // A replacement removes the old appointment once the new one is booked:
    // honoured only for this client's own appointment that has not started
    // and was not paid online. Checked before anything is booked or removed.
    let replaceId: number | null = null
    let replacedBookingId: string | null = null
    // Every appointment of the replaced booking, from its own row (never from the request).
    let replacedAppointmentIds: number[] = []
    if (replaceAppointmentId !== undefined && replaceAppointmentId !== null && replaceAppointmentId !== '') {
      replaceId = Number(replaceAppointmentId)
      if (!Number.isSafeInteger(replaceId) || replaceId <= 0) {
        return NextResponse.json({ error: 'Cita a cambiar inválida' }, { status: 400 })
      }
      let target: RescheduleTarget
      try {
        target = await rescheduleTarget(getSupabaseAdmin(), replaceId, clientId, new Date())
      } catch (err) {
        console.error('Booking: could not check the appointment to replace:', err instanceof Error ? err.message : err)
        return NextResponse.json({ error: 'No pudimos revisar la cita a cambiar. Intenta de nuevo.' }, { status: 500 })
      }
      if (!target.ok) {
        const refused = REPLACEMENT_REFUSED[target.reason]
        return NextResponse.json({ error: refused.error, reason: target.reason }, { status: refused.status })
      }
      // Half of a couples booking the site made is never moved alone (couples spec §8.4).
      if (target.sitePair) {
        return NextResponse.json(
          { error: 'Para cambiar una cita en pareja, escríbenos por WhatsApp', reason: 'multi_visit' },
          { status: 409 }
        )
      }
      replacedBookingId = target.booking.id
      // The asked appointment first; the others only for a booking the site made (rescheduleTarget).
      replacedAppointmentIds = [replaceId, ...(target.appointmentIds ?? []).filter((id) => id !== replaceId)]
    }

    // CRITICAL: Verify the client exists in Mindbody and has a name
    // This prevents bookings for non-existent or incomplete client records
    const mindbodyClient = await getClientWithCustomFields(String(clientId))
    if (!mindbodyClient) {
      console.error('Client not found in Mindbody:', clientId)
      return NextResponse.json(
        {
          error: 'Cliente no encontrado en Mindbody',
          details: 'No pudimos encontrar tu cuenta en nuestro sistema. Por favor contacta al spa.'
        },
        { status: 404 }
      )
    }

    // Auto-reactivate inactive clients — Mindbody rejects bookings for inactive records
    // even when the GET lookup succeeds. Reactivating restores full booking capability.
    if (mindbodyClient.Active === false) {
      // The log names a client by their Mindbody ids, never by email or name.
      console.warn('Client is inactive in Mindbody, attempting reactivation:', {
        Id: mindbodyClient.Id,
        UniqueId: mindbodyClient.UniqueId,
      })
      try {
        await updateClient({ Id: mindbodyClient.Id, Active: true })
      } catch (reactivateError) {
        console.error('Failed to reactivate client:', reactivateError)
        return NextResponse.json(
          {
            error: 'Tu cuenta está inactiva. Por favor contacta al spa para habilitarla.',
            details: 'Client reactivation failed'
          },
          { status: 409 }
        )
      }
    }

    // The confirmation (or change message) goes to the client's own name and
    // phone in Mindbody. Only the site's own server may name others: a paid
    // order sends its buyer's, checked by /api/checkout. A browser's body is
    // not read for them, or a signed-in visitor could send the message to any
    // number.
    const clientName: string | undefined =
      (internal ? bodyClientName : undefined) ||
      `${mindbodyClient.FirstName ?? ''} ${mindbodyClient.LastName ?? ''}`.trim() ||
      undefined
    const clientPhone: string | undefined =
      (internal ? bodyClientPhone : undefined) || mindbodyClient.MobilePhone || undefined

    // Warn if client has no name (but don't block - Mindbody might still work)
    if (!mindbodyClient.FirstName && !mindbodyClient.LastName) {
      console.warn('BOOKING WARNING: Mindbody client has no name:', {
        Id: mindbodyClient.Id,
        UniqueId: mindbodyClient.UniqueId,
      })
    } else {
      console.log('Mindbody client verified:', {
        Id: mindbodyClient.Id,
        Active: mindbodyClient.Active,
      })
    }

    // Validate services array
    if (!Array.isArray(services) || services.length === 0) {
      return NextResponse.json(
        { error: 'Debes seleccionar al menos un servicio' },
        { status: 400 }
      )
    }

    // Validate each service has required fields
    for (const service of services as BookingService[]) {
      if (!service.sessionTypeId || typeof service.sessionTypeId !== 'number') {
        return NextResponse.json(
          { error: 'Servicio inválido: falta sessionTypeId' },
          { status: 400 }
        )
      }
      if (!service.duration || typeof service.duration !== 'number' || service.duration <= 0) {
        return NextResponse.json(
          { error: 'Servicio inválido: duración debe ser mayor a 0' },
          { status: 400 }
        )
      }
    }

    // Validate startDateTime is a valid date
    const startDate = new Date(startDateTime)
    if (isNaN(startDate.getTime())) {
      return NextResponse.json(
        { error: 'Fecha/hora de inicio inválida' },
        { status: 400 }
      )
    }

    // Don't allow bookings in the past (using Panama timezone)
    if (isDateTimeInPastForPanama(startDateTime)) {
      return NextResponse.json(
        { error: 'No se puede reservar en el pasado' },
        { status: 400 }
      )
    }

    // Mindbody's addappointment REQUIRES StaffId. The widget normally sends
    // one ("any" resolves client-side from the chosen slot), but after a
    // page reload mid-flow the slot cache can be empty and staffId arrives
    // undefined — re-derive the slot's staff from our own availability logic
    // (same computation the customer saw) instead of failing with a 400.
    // All therapists able to take this exact slot, freshly computed with the
    // same availability logic the customer saw. Used both to resolve "any
    // therapist" and to retry with a different therapist when two customers
    // race for the same slot (each auto-assignment picks a different person).
    const fetchSlotStaffCandidates = async (): Promise<number[]> => {
      try {
        const requestDate = String(startDateTime).slice(0, 10)
        const requestTime = String(startDateTime).slice(11, 16) // HH:mm
        const svcList = services as BookingService[]
        const durationSum =
          Number(totalDuration) ||
          svcList.reduce((sum, sv) => sum + (Number(sv.duration) || 0), 0)
        const params = new URLSearchParams({
          locationId: String(locationId),
          serviceIds: svcList.map(sv => sv.sessionTypeId).join(','),
          startDate: requestDate,
          endDate: requestDate,
          duration: String(durationSum),
        })
        const availabilityRes = await fetch(
          `${request.nextUrl.origin}/api/mindbody/availability?${params}`,
          { headers: { 'x-internal-staff-resolution': '1' } }
        )
        const availability = await availabilityRes.json()
        const day = (availability.availableDates || []).find(
          (d: { date: string }) => d.date === requestDate
        )
        const slot = day?.slots?.find(
          (sl: { time: string; availableStaffIds?: number[] }) => sl.time === requestTime
        )
        return slot?.availableStaffIds || []
      } catch (err) {
        console.error('Slot staff candidate lookup failed:', err)
        return []
      }
    }

    // A booking for two takes its own path from here: the two therapists come
    // from who is free (the lookup above, asked with the length) and who can
    // do each treatment, never from the request.
    if (couples) {
      return await bookForTwo({
        couples,
        clientId,
        mindbodyClient,
        clientName,
        clientPhone,
        locationId,
        locationName,
        startDateTime,
        giftCode: giftCodeNote,
        emailOffer,
        pricing: { subtotalBeforeTax, taxAmount, totalWithTax },
        freeStaff: fetchSlotStaffCandidates,
      })
    }

    let staffCandidates: number[] = []
    let resolvedStaffId: number | undefined = staffId || undefined
    if (!resolvedStaffId) {
      staffCandidates = await fetchSlotStaffCandidates()
      resolvedStaffId = staffCandidates[0]
      console.log('Server-side staff fallback resolved:', resolvedStaffId, 'candidates:', staffCandidates.length)
      if (!resolvedStaffId) {
        // Nobody is free at that time any more: the slot is gone, as when
        // Mindbody refuses it below (checkout then offers "Elige otra hora").
        return NextResponse.json(
          { error: 'Ese horario ya no está disponible. Por favor elige otro horario.', timeUnavailable: true },
          { status: 409 }
        )
      }
    }

    // Build appointments array with consecutive start times
    // Use the string Id from the verified Mindbody client record — this is what
    // Mindbody's addappointment endpoint expects for the ClientId field.
    const mindbodyClientId = mindbodyClient.Id
    const appointments: Array<{
      ClientId: string
      LocationId: number
      StaffId: number | undefined
      SessionTypeId: number
      StartDateTime: string
      Notes: string | undefined
      StaffRequested: boolean
    }> = []
    let currentStartTime = new Date(startDateTime)


    const promoServiceIdSet = new Set<number>(Array.isArray(promoServiceIds) ? promoServiceIds : [])

    for (const service of services as BookingService[]) {
      // Build notes: always include "Reservado en línea" + optional promotion or global discount + optional custom notes
      // Promo-included services get the promotion name; all other discounted items get the global discount label.
      const isPromoService = promoServiceIdSet.has(service.sessionTypeId)
      const appointmentNotes = buildAppointmentNotes({
        isPromoService,
        promotionName,
        globalDiscountPercent,
        customNotes: notes,
        giftCode: giftCodeNote,
        emailOffer,
      })

      appointments.push({
        ClientId: mindbodyClientId,  // use verified string Id, not raw numeric clientId
        LocationId: locationId,
        StaffId: resolvedStaffId,
        SessionTypeId: service.sessionTypeId,
        StartDateTime: currentStartTime.toISOString().replace(/\.\d{3}Z$/, ''),
        Notes: appointmentNotes,
        StaffRequested: !!staffRequested,
      })

      // Move start time for next service
      currentStartTime = new Date(
        currentStartTime.getTime() + (service.duration * 60 * 1000)
      )
    }


    // Submit all appointments (all-or-nothing: rolls back on failure).
    // Race recovery: when the customer did NOT request a specific therapist
    // and Mindbody says the slot was just taken (another customer got the
    // same auto-assigned person seconds earlier), retry the full set with the
    // next therapist who can take this slot — up to 3 attempts total.
    // Which refusals are worth it: isRetryableStaffError, above the handler.
    let result = await addMultipleAppointments(appointments)

    if (!result.success && !staffRequested && isRetryableStaffError(result.error)) {
      if (staffCandidates.length === 0) {
        staffCandidates = await fetchSlotStaffCandidates()
      }
      const alternatives = staffCandidates.filter(id => id !== resolvedStaffId).slice(0, 4)
      for (const altStaffId of alternatives) {
        console.log('Slot race detected — retrying with alternative therapist:', altStaffId)
        const retryAppointments = appointments.map(a => ({ ...a, StaffId: altStaffId }))
        result = await addMultipleAppointments(retryAppointments)
        if (result.success) {
          resolvedStaffId = altStaffId
          break
        }
        if (!isRetryableStaffError(result.error)) break
      }
    }


    // If booking failed (any appointment couldn't be created), save to Supabase and return error
    if (!result.success) {
      console.error('Booking failed:', result.error)

      // Save failed attempt to Supabase for troubleshooting
      try {
        const supabase = getSupabaseAdmin()
        const servicesData = (services as BookingService[]).map(s => ({
          sessionTypeId: s.sessionTypeId,
          name: s.name || 'Unknown Service',
          duration: s.duration,
        }))

        await supabase.from('bookings').insert({
          confirmation_number: `FAIL-${Date.now().toString(36).toUpperCase()}`,
          status: 'failed',
          mindbody_client_id: clientId,
          client_name: clientName || null,
          client_phone: clientPhone || null,
          client_email: mindbodyClient?.Email || null,
          location_id: locationId,
          location_name: locationName || null,
          staff_id: resolvedStaffId ?? null,
          therapist_name: therapistName || null,
          staff_requested: !!staffRequested,
          appointment_start: /[Z]$/.test(startDateTime) || /[+-]\d{2}:\d{2}$/.test(startDateTime)
            ? startDateTime
            : `${startDateTime}-05:00`,
          services: servicesData,
          total_duration: totalDuration || null,
          mindbody_appointment_ids: [],
          promotion_name: promotionName || null,
          total_requested: (services as BookingService[]).length,
          total_booked: 0,
          subtotal_before_tax: subtotalBeforeTax || null,
          tax_amount: taxAmount || null,
          total_with_tax: totalWithTax || null,
          whatsapp_sent: false,
          failure_reason: result.error,
        })
      } catch (supabaseError) {
        console.error('Error saving failed booking to Supabase:', supabaseError)
      }

      return NextResponse.json(
        {
          error: 'El horario seleccionado no está disponible para todos los servicios. Por favor elige otro horario.',
          timeUnavailable: true,
        },
        { status: 409 }
      )
    }

    const successfulAppointments = result.appointments

    // Generate confirmation number
    const confirmationNumber = `MIM-${Date.now().toString(36).toUpperCase()}`

    // Get therapist name - either from request or from Mindbody response
    let finalTherapistName = therapistName
    if (!finalTherapistName && successfulAppointments.length > 0) {
      const firstAppointment = successfulAppointments[0]
      if (firstAppointment?.Staff) {
        finalTherapistName = firstAppointment.Staff.DisplayName ||
          `${firstAppointment.Staff.FirstName} ${firstAppointment.Staff.LastName}`
      }
    }

    // Couples detection (case 1): any booked service from a Parejas program
    let isCouples = false
    try {
      const sts = await getSessionTypes(true)
      const parejasPrograms = new Set<number>([PROGRAM_IDS.TRATAMIENTOS_PAREJAS, PROGRAM_IDS.PAREJAS])
      const progOf = new Map(sts.map(st => [st.Id, st.ProgramId]))
      isCouples = (services as BookingService[]).some(
        sv => parejasPrograms.has(progOf.get(sv.sessionTypeId) ?? -1)
      )
    } catch (stErr) {
      console.error('Couples program lookup failed (non-fatal):', stErr)
    }

    // Pre-compute WhatsApp notification data (used for both confirmation and change messages)
    // Use 'Nuestro equipo' only for the WhatsApp message — keep null in Supabase when no therapist selected
    let whatsappSent = false
    let watiNotificationData: {
      clientName: string; clientPhone: string; locationName: string
      date: string; time: string; services: string[]; totalDuration: number | string; therapistName: string
    } | null = null

    if (isWatiConfigured() && clientPhone && clientName) {
      const hasOffset = /[Z]$/.test(startDateTime) || /[+-]\d{2}:\d{2}$/.test(startDateTime)
      const bookingDate = new Date(hasOffset ? startDateTime : `${startDateTime}-05:00`)
      const dateStr = bookingDate.toLocaleDateString('es-PA', {
        timeZone: 'America/Panama', day: 'numeric', month: 'long', year: 'numeric',
      })
      const timeStr = bookingDate.toLocaleTimeString('es-PA', {
        timeZone: 'America/Panama', hour: 'numeric', minute: '2-digit', hour12: true,
      })
      const plainNames = (services as BookingService[]).map(s => s.name || 'Servicio').filter(Boolean)
      const serviceNames = isCouples ? [`\ud83d\udc91 Cita en pareja: ${plainNames.join(' + ')}`] : plainNames
      // Only promise a name the customer actually chose. Auto-assigned staff
      // can be reshuffled by the front desk, and "Nuestro equipo" read as a
      // person's name — "Por asignar" is unambiguous.
      const whatsappTherapistName = staffRequested
        ? (finalTherapistName || 'Por asignar')
        : 'Por asignar'

      const svcDurations = [...new Set((services as BookingService[]).map(sv => sv.duration).filter(Boolean))]
      watiNotificationData = {
        clientName, clientPhone,
        locationName: locationName || 'Mimosa Spa Retreat',
        date: dateStr, time: timeStr,
        services: serviceNames,
        totalDuration: isCouples && svcDurations.length > 0 ? svcDurations.join(' y ') : totalDuration || 60,
        therapistName: whatsappTherapistName,
      }

      // For new bookings (not replacements) send confirmation immediately.
      // For replacements, the change message is sent after the old appointment is cancelled below.
      if (replaceId === null) {
        try {
          const watiResult = await sendBookingConfirmation(watiNotificationData)
          whatsappSent = watiResult.result
          if (!watiResult.result) {
            console.warn('WhatsApp confirmation failed:', watiResult.error)
          }
        } catch (watiError) {
          console.error('Error sending WhatsApp confirmation:', watiError)
        }
      }
    }

    // Email fallback: customer has no phone, or the WhatsApp send failed —
    // they still hear from us if Mindbody has their email.
    if (!whatsappSent && replaceId === null && isEmailConfigured() && mindbodyClient?.Email) {
      try {
        const hasOffset = /[Z]$/.test(startDateTime) || /[+-]\d{2}:\d{2}$/.test(startDateTime)
        const bookingDate = new Date(hasOffset ? startDateTime : `${startDateTime}-05:00`)
        const mail = bookingConfirmationEmail({
          clientName: clientName || mindbodyClient.FirstName || 'Cliente',
          locationName: locationName || 'Mimosa Spa Retreat',
          date: bookingDate.toLocaleDateString('es-PA', { timeZone: 'America/Panama', day: 'numeric', month: 'long', year: 'numeric' }),
          time: bookingDate.toLocaleTimeString('es-PA', { timeZone: 'America/Panama', hour: 'numeric', minute: '2-digit', hour12: true }),
          services: (services as BookingService[]).map(sv => sv.name || 'Servicio'),
          therapistName: staffRequested ? (finalTherapistName || undefined) : undefined,
          isCouples,
        })
        const emailResult = await sendEmail({ to: mindbodyClient.Email, ...mail, kind: 'booking' })
        console.log('Confirmation email fallback:', emailResult.ok ? 'sent' : emailResult.error)
      } catch (emailErr) {
        console.error('Confirmation email fallback failed:', emailErr)
      }
    }

    // Save booking to Supabase (never block the booking response)
    try {
      const supabase = getSupabaseAdmin()

      const mindbodyAppointmentIds = successfulAppointments
        .map(apt => apt?.Id)
        .filter((id): id is number => typeof id === 'number')

      const servicesData = (services as BookingService[]).map(s => ({
        sessionTypeId: s.sessionTypeId,
        name: s.name || 'Unknown Service',
        duration: s.duration,
      }))

      const { error: insertError } = await supabase
        .from('bookings')
        .insert({
          confirmation_number: confirmationNumber,
          status: 'confirmed',
          mindbody_client_id: clientId,
          client_name: clientName || null,
          client_phone: clientPhone || null,
          client_email: mindbodyClient?.Email || null,
          location_id: locationId,
          location_name: locationName || null,
          staff_id: resolvedStaffId ?? null,
          therapist_name: finalTherapistName || null,
          staff_requested: !!staffRequested,
          // Store with Panama offset (-05:00) so Supabase saves the correct UTC value.
          // Without it, Supabase treats the bare datetime as UTC, causing a 5-hour shift.
          appointment_start: /[Z]$/.test(startDateTime) || /[+-]\d{2}:\d{2}$/.test(startDateTime)
            ? startDateTime
            : `${startDateTime}-05:00`,
          services: servicesData,
          total_duration: totalDuration || null,
          mindbody_appointment_ids: mindbodyAppointmentIds,
          promotion_name: promotionName || null,
          total_requested: (services as BookingService[]).length,
          total_booked: successfulAppointments.length,
          subtotal_before_tax: subtotalBeforeTax || null,
          tax_amount: taxAmount || null,
          total_with_tax: totalWithTax || null,
          whatsapp_sent: whatsappSent,
          is_couples: isCouples,
        })

      if (insertError) {
        console.error('Failed to save booking to Supabase:', insertError)
      } else {
      }
    } catch (supabaseError) {
      console.error('Error saving booking to Supabase:', supabaseError)
    }

    // Cancel the old booking if this is a replacement (checked above: this
    // client's, not started, not paid). The asked appointment first: when it
    // can't be cancelled nothing else is. Then, for a booking the site made,
    // its other appointments (the site books one per treatment and add-on).
    // The ids come from that booking's own row, never from the request. The
    // row is marked cancelled, and the change message sent, only when all of
    // them are gone.
    let replacedOldAppointment = false
    if (replaceId !== null) {
      // Don't fail the response on a cancel that fails: the new booking is already created.
      const cancelOld = async (oldId: number): Promise<boolean> => {
        try {
          if (await removeAppointment(oldId)) return true
          console.warn('Could not cancel old appointment', oldId, '— new booking still confirmed')
        } catch (cancelErr) {
          console.error('Error cancelling old appointment', oldId, cancelErr)
        }
        return false
      }
      const [askedId, ...otherIds] = replacedAppointmentIds
      if (await cancelOld(askedId)) {
        let removedAll = true
        for (const oldId of otherIds) {
          if (!(await cancelOld(oldId))) removedAll = false
        }
        replacedOldAppointment = removedAll
      }
      if (replacedOldAppointment) {
        // Update old booking status in Supabase (the row the check above found)
        try {
          const supabase = getSupabaseAdmin()
          await supabase
            .from('bookings')
            .update({ status: 'cancelled' })
            .eq('id', replacedBookingId)
        } catch (updateErr) {
          console.error('Error updating old booking status:', updateErr)
        }

        // Send a single "cambio de cita" message with the new appointment details
        if (watiNotificationData) {
          try {
            const watiResult = await sendBookingChange(watiNotificationData)
            whatsappSent = watiResult.result
            if (!watiResult.result) {
              console.warn('WhatsApp change notification failed:', watiResult.error)
            }
          } catch (changeWatiErr) {
            console.error('Error sending change WhatsApp:', changeWatiErr)
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      confirmationNumber,
      appointments: successfulAppointments,
      totalBooked: successfulAppointments.length,
      totalRequested: services.length,
      whatsappSent,
      replaced: replacedOldAppointment,
      message: 'Todos los servicios reservados exitosamente'
    })

  } catch (error) {
    console.error('Booking error:', error)
    return NextResponse.json(
      { error: sanitizeError(error) },
      { status: 500 }
    )
  }
}
