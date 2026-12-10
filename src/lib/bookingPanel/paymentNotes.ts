import { usdWhole } from '@/lib/money'
import { peakDaysLabel, type PaymentReason } from './paymentChoices'

// The lines beside "¿Cómo quieres pagar tu cita?" (spec section 6). Spanish
// verbatim from the spec; the peak days come from the setting, never fixed.

/** Why only one choice shows, when the client is told: peak days, promotions and couples appointments. */
export function reasonLine(reason: PaymentReason, peakDays: number[], en: boolean): string | null {
  if (reason === 'peak') {
    const days = peakDaysLabel(peakDays, en)
    return en ? `${days} are confirmed with online payment.` : `Los ${days} se confirman con pago en línea.`
  }
  if (reason === 'promotion') return en ? 'Promotions are paid at the spa.' : 'Las promociones se pagan en el spa.'
  if (reason === 'couples') return en ? 'A couples appointment is paid at the spa.' : 'La cita en pareja se paga en el spa.'
  return null
}

/** Gift cards in the bag are paid online now, whichever way the appointment is paid. */
export function giftCardsLine(count: number, cents: number, en: boolean): string | null {
  if (count <= 0) return null
  const x = usdWhole(cents)
  if (count === 1) return en ? `The gift card (${x}) is paid online now.` : `La gift card (${x}) se paga ahora en línea.`
  return en ? `The gift cards (${x}) are paid online now.` : `Las gift cards (${x}) se pagan ahora en línea.`
}

/** On the online choice while the online discount is on. */
export function onlineDiscountLine(percent: number, en: boolean): string | null {
  if (!(percent > 0)) return null
  return en ? `${percent}% off paying online` : `${percent}% menos pagando en línea`
}

/** Shown before paying online (see "Cancellation of a paid appointment" in the spec). */
export const CANCEL_RULE = {
  es: 'Si cancelas con 24 h de anticipación, tu tratamiento pagado queda en tu cuenta para reagendar.',
  en: 'If you cancel 24 hours ahead, your paid treatment stays on your account to rebook.',
}
