// ===========================================
// WATI API UTILITY
// Server-side only - handles WhatsApp notifications
// ===========================================

import { isSendableWhatsAppNumber, whatsAppNumber } from '@/lib/portal/phones'

// v1 API uses the full URL including account ID (e.g. https://live-mt-server.wati.io/1036696)
const WATI_API_URL = process.env.WATI_API_URL || 'https://live-mt-server.wati.io'
const WATI_ACCESS_TOKEN = process.env.WATI_ACCESS_TOKEN || process.env.WATI_API_KEY

// ===========================================
// TYPES
// ===========================================

/**
 * What a send answers. `error` is ours (not configured, a refused number, the
 * network, an HTTP error); the rest is WATI's own answer, handed back whole.
 * WATI writes the reason of a refusal in `info` or `message`. With a message
 * it takes it answers `validWhatsAppNumber`, which does not say what becomes
 * of the message: `false` was seen for a landline whose message failed (7 Dec
 * 2026) and for mobiles new to WATI whose messages arrived (7 and 8 Dec 2026).
 */
export interface WatiResponse {
  result: boolean
  info?: string | null
  message?: string | null
  error?: string
  validWhatsAppNumber?: boolean
}

interface BookingConfirmationData {
  clientName: string
  clientPhone: string
  locationName: string
  date: string // "Lunes, 15 de Enero 2026"
  time: string // "10:00 AM"
  services: string[] // Array of service names
  // Minutes; couples visits pass a joined string like "60 y 90"
  totalDuration: number | string
  therapistName: string
}

interface ReminderData {
  clientName: string
  clientPhone: string
  locationName: string
  date: string
  time: string
  appointmentId: string
}

// ===========================================
// HELPER FUNCTIONS
// ===========================================

// One way of writing a number, shared with the portal's sign-in code check
// (lib/portal/phones.ts): digits, with Panama's code in front of eight digits.
function formatPhoneForWati(phone: string): string {
  return whatsAppNumber(phone)
}

// ===========================================
// PLACEHOLDER PHONE DETECTION
// Reception stores 6000-0000 on Mindbody clients who have no real phone.
// Sending WATI templates to it lands on whoever actually owns that WhatsApp
// number (a real customer) — a data leak. Treat any placeholder-looking
// number as "no phone" everywhere we'd otherwise send a template/message.
// ===========================================

// The rule itself lives in lib/portal/phones.ts (isSendableWhatsAppNumber),
// where the gift card checkout shares it.
export function isPlaceholderPhone(phone: string): boolean {
  return !isSendableWhatsAppNumber(phone)
}

/**
 * How long WATI is waited for by a caller that cannot wait for ever: a gift
 * card's send marks its order first, and its delivery check asks about many
 * numbers in one run of the cron.
 */
export const WATI_TIMEOUT_MS = 10_000
/** The reason handed back when WATI did not answer in that time. */
export const WATI_NO_ANSWER = 'WATI did not answer'
const timedOut = (error: unknown): boolean => (error as { name?: string } | null)?.name === 'TimeoutError'

// ===========================================
// API REQUEST HELPER
// POST /api/v1/sendTemplateMessage?whatsappNumber=PHONE
// ===========================================

/**
 * The forms a value sent to WATI can take when WATI repeats it in an error:
 * as sent, JSON-escaped, and JSON-escaped with every non-ASCII character
 * written as \uXXXX in lower- or upper-case hex (an emoji as its surrogate
 * pair, since the replace below walks UTF-16 code units).
 */
function echoedForms(value: string): string[] {
  const json = JSON.stringify(value).slice(1, -1)
  const ascii = (upper: boolean) =>
    json.replace(/[\u0080-\uffff]/g, (ch) => {
      const hex = ch.charCodeAt(0).toString(16).padStart(4, '0')
      return `\\u${upper ? hex.toUpperCase() : hex}`
    })
  return [...new Set([value, json, ascii(false), ascii(true)])]
}

async function sendTemplate(
  phone: string,
  templateName: string,
  parameters: Array<{ name: string; value: string }>,
  // `secret`: the values are a way in (a sign-in code). They are sent, and
  // written to no log, neither in the request nor in WATI's answer, which
  // repeats them. `timeoutMs`: the send gives up when WATI has not answered
  // in that time (WATI_NO_ANSWER); without it the send waits, as it always did.
  // `mask`: with `secret` only, more terms kept out of WATI's error text, in
  // every form a value is (a name inside a longer value, which WATI may
  // escape or cut short so the whole value no longer matches).
  options: { secret?: boolean; timeoutMs?: number; mask?: string[] } = {}
): Promise<WatiResponse> {
  if (!WATI_ACCESS_TOKEN) {
    console.warn('WATI_ACCESS_TOKEN not configured')
    return { result: false, error: 'WATI not configured' }
  }

  if (isPlaceholderPhone(phone)) {
    // The jobs that send by themselves (reminders, welcomes, the appointment
    // sync) check the number first and do not come here. What still does is
    // said without the number: one with a digit missing is a client's own.
    console.warn(`WATI send not attempted: the number cannot receive WhatsApp (template: ${templateName})`)
    return { result: false, error: 'placeholder phone' }
  }

  const formattedPhone = formatPhoneForWati(phone)
  const url = `${WATI_API_URL}/api/v1/sendTemplateMessage?whatsappNumber=${formattedPhone}`
  const body = {
    template_name: templateName,
    broadcast_name: templateName,
    parameters,
  }

  try {
    // The log says which template went and how WATI answered. The number (it
    // is in the address), the values (a client's name is among them) and the
    // contact WATI repeats in its answer are written to no log.
    const startedAt = Date.now()
    console.log(
      `WATI request: POST /api/v1/sendTemplateMessage template=${templateName} ` +
        `parameters=${parameters.map((p) => p.name).join(', ') || 'none'}`
    )

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${WATI_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    })

    if (!response.ok) {
      let errorText = await response.text()
      // WATI's text for an error may repeat the values it was sent, raw or
      // \u-escaped in its JSON. Longest first: a short value ("60 min") must
      // not break up a longer one that holds it before that one is masked.
      if (options.secret) {
        const terms = [...parameters.map(({ value }) => value), ...(options.mask ?? [])]
        const forms = terms.flatMap((term) => (term ? echoedForms(term) : []))
        for (const form of forms.sort((a, b) => b.length - a.length)) {
          errorText = errorText.split(form).join('[not logged]')
        }
      }
      console.error(`WATI API error: ${response.status}`, errorText)
      return { result: false, error: `HTTP ${response.status}: ${errorText}` }
    }

    const responseData = await response.json()
    // WATI's reason for a refusal may repeat the number it was sent.
    const withoutNumber = (text: unknown) =>
      typeof text === 'string' ? (formattedPhone ? text.split(formattedPhone).join('[not logged]') : text) : undefined
    console.log(
      `WATI response: ${response.status} in ${Date.now() - startedAt} ms ` +
        JSON.stringify(
          options.secret
            ? { result: responseData?.result, template_name: templateName }
            : {
                result: responseData?.result,
                template_name: templateName,
                validWhatsAppNumber: responseData?.validWhatsAppNumber,
                info: withoutNumber(responseData?.info),
                message: withoutNumber(responseData?.message),
              }
        )
    )
    return responseData
  } catch (error) {
    if (timedOut(error)) {
      console.error(`WATI did not answer in ${options.timeoutMs} ms (template: ${templateName})`)
      return { result: false, error: WATI_NO_ANSWER }
    }
    console.error('WATI API request failed:', error)
    return { result: false, error: String(error) }
  }
}

// ===========================================
// SEND TEMPLATE MESSAGE (generic)
// ===========================================

export async function sendTemplateMessage(
  phone: string,
  templateName: string,
  parameters: Array<{ name: string; value: string }>,
  // `secret`: the values are written to no log (a gift card's link is the card).
  // `timeoutMs`: give up when WATI has not answered in that time.
  options: { secret?: boolean; timeoutMs?: number } = {}
): Promise<WatiResponse> {
  return sendTemplate(phone, templateName, parameters, options)
}

// ===========================================
// READ A NUMBER'S LATEST MESSAGES
// GET /api/v1/getMessages/PHONE?pageSize=N&pageNumber=1
// What WATI holds for a number, newest first, each with how it ended
// (`statusString`: SENT, DELIVERED, READ, FAILED with `failedDetail`). The
// gift card delivery check reads it (giftshop/whatsappDelivery.ts). The answer
// is a conversation with a client: nothing of it is written to a log. WATI is
// waited for `timeoutMs` and no longer.
// ===========================================

export async function getRecentMessages(
  phone: string,
  pageSize = 30,
  timeoutMs = WATI_TIMEOUT_MS
): Promise<{ ok: true; items: unknown[] } | { ok: false; error: string }> {
  if (!WATI_ACCESS_TOKEN) return { ok: false, error: 'WATI not configured' }
  if (isPlaceholderPhone(phone)) return { ok: false, error: 'placeholder phone' }

  const url = `${WATI_API_URL}/api/v1/getMessages/${formatPhoneForWati(phone)}?pageSize=${pageSize}&pageNumber=1`
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${WATI_ACCESS_TOKEN}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }
    const data = await response.json()
    const items = data?.messages?.items
    return Array.isArray(items) ? { ok: true, items } : { ok: false, error: 'no message list' }
  } catch (error) {
    if (timedOut(error)) return { ok: false, error: WATI_NO_ANSWER }
    return { ok: false, error: String(error) }
  }
}

// Template: "Mimosa {{2}}" — strip the "Mimosa " prefix from location names
function stripMimosaPrefix(locationName: string): string {
  return locationName.replace(/^Mimosa\s+/i, '').trim() || locationName
}

// ===========================================
// BOOKING CONFIRMATION NOTIFICATION
// Template: confirmacion_cita
// {{1}} nombre, {{2}} ubicacion, {{3}} fecha, {{4}} hora,
// {{5}} duracion, {{6}} terapeuta, {{7}} servicios
// ===========================================

export async function sendBookingConfirmation(
  data: BookingConfirmationData,
  // `secret`: the values are written to no log, nor to the reason handed back
  // (a couples booking's services name the companion); `mask`: with `secret`,
  // more terms kept out the same way (the companion's name on its own).
  // Left out: as always.
  options: { secret?: boolean; mask?: string[] } = {}
): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'confirmacion_cita2', [
    { name: '1', value: data.clientName },
    { name: '2', value: stripMimosaPrefix(data.locationName) },
    { name: '3', value: data.date },
    { name: '4', value: data.time },
    { name: '5', value: `${data.totalDuration} min` },
    { name: '6', value: data.therapistName },
    { name: '7', value: data.services.join(', ') },
  ], options)
}

// ===========================================
// BOOKING CHANGE NOTIFICATION
// Template: cambio_cita
// {{1}} nombre, {{2}} ubicacion, {{3}} fecha, {{4}} hora,
// {{5}} duracion, {{6}} terapeuta, {{7}} servicios
// ===========================================

export async function sendBookingChange(
  data: BookingConfirmationData
): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'cambio_cita', [
    { name: '1', value: data.clientName },
    { name: '2', value: stripMimosaPrefix(data.locationName) },
    { name: '3', value: data.date },
    { name: '4', value: data.time },
    { name: '5', value: `${data.totalDuration} min` },
    { name: '6', value: data.therapistName },
    { name: '7', value: data.services.join(', ') },
  ])
}

// ===========================================
// BOOKING CANCELLATION NOTIFICATION
// Template: cancelacion_cita
// {{1}} nombre, {{2}} ubicacion, {{3}} fecha, {{4}} hora.
// The reagendar link is STATIC in the template body
// (https://www.mimosaretreat.com/es/reservar) — 4 variables only.
// Sent when a confirmed online booking is cancelled in Mindbody (front
// desk/phone) so the customer hears it from us, not silence.
// ===========================================

export async function sendBookingCancellation(data: {
  clientName: string
  clientPhone: string
  locationName: string
  date: string
  time: string
  /** Kept for the email fallback's deep link; unused by the WATI template */
  serviceId?: number
}): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'cancelacion_cita', [
    { name: '1', value: data.clientName },
    { name: '2', value: stripMimosaPrefix(data.locationName) },
    { name: '3', value: data.date },
    { name: '4', value: data.time },
  ])
}

// ===========================================
// BOOKING REMINDER NOTIFICATION (24h before)
// Template: recordatorio_cita
// {{1}} nombre, {{2}} ubicacion, {{3}} fecha, {{4}} hora
// URL buttons use appointmentId
// ===========================================

export async function sendBookingReminder(
  data: ReminderData
): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'recordatorio_cita4', [
    { name: '1', value: data.clientName },
    { name: '2', value: stripMimosaPrefix(data.locationName) },
    { name: '3', value: data.date },
    { name: '4', value: data.time },
    { name: '5', value: data.appointmentId },
  ])
}

// ===========================================
// LIFECYCLE MESSAGES (MARKETING templates — must be created + approved in WATI)
// House rule: no variables at the end of the body; URLs static in the body.
// ===========================================

// Template: bienvenida_mimosa2 — {{1}} nombre
export async function sendWelcome(data: {
  clientName: string
  clientPhone: string
}): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'bienvenida_mimosa2', [
    { name: '1', value: data.clientName },
  ])
}

// Template: gracias_primera_visita — {{1}} nombre, {{2}} link de reseña Google
// (per-location; the variable sits mid-body, text follows it)
export async function sendFirstVisitThanks(data: {
  clientName: string
  clientPhone: string
  reviewUrl: string
}): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'gracias_primera_visita', [
    { name: '1', value: data.clientName },
    { name: '2', value: data.reviewUrl },
  ])
}

// Template: cumpleanos_mimosa — {{1}} nombre
export async function sendBirthday(data: {
  clientName: string
  clientPhone: string
}): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'cumpleanos_mimosa', [
    { name: '1', value: data.clientName },
  ])
}

// ===========================================
// WHATSAPP OTP CODE (6-digit code verification)
// ===========================================

/**
 * Sends a 6-digit OTP code via WhatsApp using the codigo_verificacion template.
 *
 * Template: codigo_verificacion (Authentication category, Spanish)
 * Body (fixed by Meta): "Tu código de verificación es {{1}} Por tu seguridad, no lo compartas."
 * Footer (fixed): "Este código caduca en 10 minutos."
 */
export async function sendOtpCode(
  phone: string,
  otpCode: string
): Promise<WatiResponse> {
  return sendTemplate(phone, 'codigo_verificacion', [{ name: '1', value: otpCode }], { secret: true })
}

// ===========================================
// PHONE VERIFICATION VIA WHATSAPP (link-based)
// ===========================================

interface VerificationData {
  clientName: string
  clientPhone: string
  verificationUrl: string
}

export async function sendPhoneVerification(
  data: VerificationData
): Promise<WatiResponse> {
  return sendTemplate(data.clientPhone, 'verificacion_telefono', [{ name: '1', value: data.clientName }])
}

// ===========================================
// CHECK IF WATI IS CONFIGURED
// ===========================================

export function isWatiConfigured(): boolean {
  return Boolean(WATI_ACCESS_TOKEN)
}
