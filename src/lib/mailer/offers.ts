import type { SupabaseClient } from '@supabase/supabase-js'
import { peakDaysLabel } from '@/lib/bookingPanel/paymentChoices'

// Offer codes: made for a client (personal) or shared (campaign), checked at
// booking time, marked used once the booking is made.

export type OfferRefusal = 'not_found' | 'inactive' | 'expired' | 'weekday' | 'used' | 'not_first_visit'
export type OfferCheck =
  | { ok: true; code: string; offerName: string; promotionId: string | null }
  | { ok: false; reason: OfferRefusal; weekdays?: number[] }

// No 0/O, 1/I or L: codes get read out and typed by hand.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** Six characters from the alphabet. A clash with an existing code is the caller's to retry. */
export function newPersonalCode(rand: () => number = Math.random): string {
  let code = ''
  for (let i = 0; i < 6; i++) code += ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(rand() * ALPHABET.length))]
  return code
}

const normalizeCode = (code: string) => code.trim().toUpperCase()

export async function checkOffer(
  db: SupabaseClient,
  i: { code: string; clientId: string; appointmentDate: string; hasEarlierVisit: () => Promise<boolean> }
): Promise<OfferCheck> {
  const code = normalizeCode(i.code)
  const { data: offer, error } = await db.from('email_offers').select('*').eq('code', code).maybeSingle()
  if (error) throw new Error(`checkOffer: ${error.message}`)
  if (!offer) return { ok: false, reason: 'not_found' }
  // Someone else's personal code looks like no code at all, whatever else is wrong with it.
  if (offer.kind === 'personal' && offer.client_id !== i.clientId) return { ok: false, reason: 'not_found' }
  if (!offer.active) return { ok: false, reason: 'inactive' }
  // valid_until is inclusive; both are YYYY-MM-DD so text order is date order.
  if (i.appointmentDate > String(offer.valid_until)) return { ok: false, reason: 'expired' }
  // The date is already the spa's Panama date: read its weekday from the date itself.
  const weekdays: number[] = offer.weekdays ?? [1, 2, 3, 4]
  const weekday = new Date(`${i.appointmentDate}T12:00:00Z`).getUTCDay()
  if (!weekdays.includes(weekday)) return { ok: false, reason: 'weekday', weekdays }
  const { data: use, error: useError } = await db
    .from('email_offer_uses')
    .select('code')
    .eq('code', code)
    .eq('client_id', i.clientId)
    .maybeSingle()
  if (useError) throw new Error(`checkOffer: ${useError.message}`)
  if (use) return { ok: false, reason: 'used' }
  if (offer.first_visit_only && (await i.hasEarlierVisit())) return { ok: false, reason: 'not_first_visit' }
  return { ok: true, code, offerName: offer.offer_name, promotionId: offer.promotion_id ?? null }
}

export async function markOfferUsed(
  db: SupabaseClient,
  i: { code: string; clientId: string; appointmentId: number | null }
): Promise<void> {
  const { error } = await db
    .from('email_offer_uses')
    .upsert(
      { code: normalizeCode(i.code), client_id: i.clientId, appointment_id: i.appointmentId },
      { onConflict: 'code,client_id', ignoreDuplicates: true }
    )
  if (error) throw new Error(`markOfferUsed: ${error.message}`)
}

const isMonThu = (days: number[]) => days.length === 4 && [1, 2, 3, 4].every((d) => days.includes(d))

export function offerRefusalText(reason: OfferRefusal, en: boolean, weekdays?: number[]): string {
  switch (reason) {
    case 'weekday': {
      if (!weekdays || isMonThu(weekdays))
        return en
          ? 'Your offer is valid Monday to Thursday. Pick another day to use it.'
          : 'Tu oferta aplica de lunes a jueves. Elige otro día para usarla.'
      return en
        ? `Your offer is valid on ${peakDaysLabel(weekdays, true)}. Pick another day to use it.`
        : `Tu oferta aplica los ${peakDaysLabel(weekdays, false)}. Elige otro día para usarla.`
    }
    case 'expired':
      return en ? 'This offer has expired.' : 'Esta oferta ya venció.'
    case 'used':
      return en ? "You've already used this offer." : 'Ya usaste esta oferta.'
    case 'not_first_visit':
      return en ? 'This offer is for your first visit to Mimosa.' : 'Esta oferta es para tu primera visita a Mimosa.'
    default:
      return en ? "This offer code isn't valid." : 'Este código de oferta no es válido.'
  }
}

/**
 * Why a link-only promotion (`promotions.hidden`, the Arrocha link) was not
 * booked: its code's own refusal; `needs_link` when no code came with it or
 * the code belongs to another promotion; `unavailable` when the code could
 * not be checked (or names no offer to note).
 */
export type LinkOnlyRefusal = OfferRefusal | 'needs_link' | 'unavailable'

const LINK_ONLY_REFUSALS: readonly string[] = [
  'not_found', 'inactive', 'expired', 'weekday', 'used', 'not_first_visit', 'needs_link', 'unavailable',
]

export function isLinkOnlyRefusal(v: unknown): v is LinkOnlyRefusal {
  return typeof v === 'string' && LINK_ONLY_REFUSALS.includes(v)
}

/** What the client reads when a link-only promotion is refused: the code's own refusal, else why. */
export function linkOnlyRefusalText(reason: LinkOnlyRefusal, en: boolean, weekdays?: number[]): string {
  if (reason === 'needs_link') {
    return en
      ? 'This promotion can only be booked from the link in its email, with its code.'
      : 'Esta promoción solo se reserva desde el enlace de su correo, con su código.'
  }
  if (reason === 'unavailable') {
    return en ? 'We could not check your offer. Please try again.' : 'No pudimos verificar tu oferta. Intenta de nuevo.'
  }
  return offerRefusalText(reason, en, weekdays)
}
