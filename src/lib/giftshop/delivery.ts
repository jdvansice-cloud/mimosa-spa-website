// How a gift card reaches the recipient. The buyer picks exactly one channel
// in the shop; the server stores only the contact field for that channel so
// the fulfillment's "email whenever an address exists, WhatsApp additive"
// rule yields exactly one delivery.
import { isSendableWhatsAppNumber, whatsAppNumber } from '@/lib/portal/phones'

export type DeliveryMethod = 'email' | 'whatsapp' | 'self' | 'pickup'

export interface DeliveryInput {
  deliveryMethod?: unknown
  recipientEmail?: unknown
  recipientPhone?: unknown
  /** The spa (a pickup config id) where a 'pickup' card is collected. */
  pickupConfigId?: unknown
}

export interface DeliveryResolved {
  ok: true
  method: DeliveryMethod
  recipientEmail: string | null
  recipientPhone: string | null
  deliveryEmail: boolean
  deliveryWhatsapp: boolean
  allowSchedule: boolean
  pickupConfigId: string | null
}

export interface DeliveryRejected {
  ok: false
  error: string
}

/** Pick-up is switched off, or the spas that offer it could not be read. */
export const PICKUP_UNAVAILABLE = 'La recogida en el spa no está disponible en este momento.'

/** The number was written, and no WhatsApp message could be sent to it (too short, a made-up number). */
export const WHATSAPP_NUMBER_INVALID = 'Revisa el WhatsApp de quien recibe: escribe el número completo, con el código del país.'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function cleanEmail(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase().slice(0, 160) : ''
}

/** WATI format: digits only, country code first, no plus sign. */
function cleanPhone(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\D/g, '').slice(0, 24) : ''
}

export function resolveDelivery(
  input: DeliveryInput,
  opts: { pickupBranches?: readonly string[] } = {},
): DeliveryResolved | DeliveryRejected {
  const email = cleanEmail(input.recipientEmail)
  const phone = cleanPhone(input.recipientPhone)

  // Legacy clients (no deliveryMethod) keep the pre-launch derivation.
  if (input.deliveryMethod === undefined) {
    if (email && !EMAIL_RE.test(email)) return { ok: false, error: 'Correo del destinatario inválido' }
    // Only a phone: the card goes by WhatsApp, so the number follows the rule of that method.
    const byWhatsapp = !email && !!phone
    if (byWhatsapp && !isSendableWhatsAppNumber(phone)) return { ok: false, error: WHATSAPP_NUMBER_INVALID }
    return {
      ok: true,
      method: email ? 'email' : phone ? 'whatsapp' : 'self',
      recipientEmail: email || null,
      recipientPhone: (byWhatsapp ? whatsAppNumber(phone) : phone) || null,
      deliveryEmail: !!email,
      deliveryWhatsapp: !!phone,
      allowSchedule: !!(email || phone),
      pickupConfigId: null,
    }
  }

  switch (input.deliveryMethod) {
    case 'email':
      if (!email) return { ok: false, error: 'Indica el correo de quien recibe' }
      if (!EMAIL_RE.test(email)) return { ok: false, error: 'Correo del destinatario inválido' }
      return { ok: true, method: 'email', recipientEmail: email, recipientPhone: null, deliveryEmail: true, deliveryWhatsapp: false, allowSchedule: true, pickupConfigId: null }
    case 'whatsapp':
      if (!phone) return { ok: false, error: 'Indica el WhatsApp de quien recibe' }
      // The sender refuses these numbers; refused here, nothing is charged for a message that could not leave.
      if (!isSendableWhatsAppNumber(phone)) return { ok: false, error: WHATSAPP_NUMBER_INVALID }
      // Kept as it is sent: eight digits are a Panamanian number and get 507.
      return { ok: true, method: 'whatsapp', recipientEmail: null, recipientPhone: whatsAppNumber(phone), deliveryEmail: false, deliveryWhatsapp: true, allowSchedule: true, pickupConfigId: null }
    case 'self':
      return { ok: true, method: 'self', recipientEmail: null, recipientPhone: null, deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false, pickupConfigId: null }
    case 'pickup': {
      if (!opts.pickupBranches?.length) return { ok: false, error: PICKUP_UNAVAILABLE }
      const id = typeof input.pickupConfigId === 'string' ? input.pickupConfigId : ''
      if (!id || !opts.pickupBranches?.includes(id)) return { ok: false, error: 'Elige el spa donde se recoge la tarjeta' }
      return { ok: true, method: 'pickup', recipientEmail: null, recipientPhone: null, deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false, pickupConfigId: id }
    }
    default:
      return { ok: false, error: 'Método de entrega inválido' }
  }
}

/**
 * How a paid gift-card line of the bag is delivered, in the words of the
 * gc_orders row made from it. One place, because two readers must agree: the
 * pipeline writing that row, and the thank-you page describing the card before
 * the row exists. A chosen day is sent at 9:00 in Panama (14:00 UTC).
 */
export function lineDelivery(line: {
  /** Absent on lines saved before the method was stored. */
  gc_delivery_method?: string | null
  gc_recipient_email: string | null
  gc_delivery_date: string | null
}): { delivery_email: boolean; delivery_whatsapp: boolean; scheduled_send_at: string | null } {
  const method = line.gc_delivery_method ?? (line.gc_recipient_email ? 'email' : 'self')
  return {
    delivery_email: method === 'email',
    delivery_whatsapp: method === 'whatsapp',
    // A pick-up card is handed over at a spa: it never has a send day.
    scheduled_send_at: method !== 'pickup' && line.gc_delivery_date ? `${line.gc_delivery_date}T14:00:00.000Z` : null,
  }
}
