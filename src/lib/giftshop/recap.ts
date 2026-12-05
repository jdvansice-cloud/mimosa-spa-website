import { longDateLabel, pickupLine } from './thankYou'

// One line on the pay step so the buyer confirms the decision that matters
// most before paying: who receives the card, how, and when.
export interface RecapInput {
  recipientName: string
  deliveryMethod: 'email' | 'whatsapp' | 'self' | 'pickup'
  recipientEmail: string
  recipientPhone: string
  /** YYYY-MM-DD from the date input, or '' */
  scheduledDate: string
  /** A pick-up card: the name of the chosen spa. */
  pickupSpaName?: string
}

export function recapLine(i: RecapInput, locale: 'es' | 'en'): string {
  const en = locale === 'en'
  const who = en ? `For ${i.recipientName.trim()}` : `Para ${i.recipientName.trim()}`
  // A pick-up card has no send day: it is handed over at the spa.
  if (i.deliveryMethod === 'pickup') return `${who} · ${pickupLine(i.pickupSpaName, locale)}`
  if (i.deliveryMethod === 'self') {
    return en ? `${who} · we hand it to you in your receipt` : `${who} · te la entregamos a ti en el comprobante`
  }
  const how =
    i.deliveryMethod === 'email'
      ? en ? `by email to ${i.recipientEmail.trim()}` : `por correo a ${i.recipientEmail.trim()}`
      : en ? `by WhatsApp to +${i.recipientPhone.replace(/\D/g, '')}` : `por WhatsApp al +${i.recipientPhone.replace(/\D/g, '')}`
  const when = i.scheduledDate
    ? en ? `sent on ${longDateLabel(`${i.scheduledDate}T14:00:00.000Z`, 'en')}` : `se envía el ${longDateLabel(`${i.scheduledDate}T14:00:00.000Z`, 'es')}`
    : en ? 'sent when you pay' : 'se envía al pagar'
  return `${who} · ${how} · ${when}`
}

/** How a gift card in the bag reaches its recipient, as the bag lists it. */
export function bagDeliveryLine(
  g: {
    deliveryMethod: 'email' | 'whatsapp' | 'self' | 'pickup'
    recipientEmail?: string
    recipientPhone?: string
    gcPickupConfigId?: string
    gcPickupName?: string
  },
  locale: string,
): string {
  const en = locale === 'en'
  if (g.deliveryMethod === 'pickup') return pickupLine(g.gcPickupName, locale)
  if (g.deliveryMethod === 'email' && g.recipientEmail) {
    return en ? `by email to ${g.recipientEmail}` : `por correo a ${g.recipientEmail}`
  }
  if (g.deliveryMethod === 'whatsapp' && g.recipientPhone) {
    const p = `+${g.recipientPhone.replace(/\D/g, '')}`
    return en ? `by WhatsApp to ${p}` : `por WhatsApp al ${p}`
  }
  return en ? 'delivered to you' : 'te la entregamos a ti'
}
