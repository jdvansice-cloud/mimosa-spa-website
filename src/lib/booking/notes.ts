// Mindbody appointment note for online bookings. Parts joined by ' | '.
// Camila (the WhatsApp agent) mirrors this format; keep the order stable.
export function buildAppointmentNotes(o: {
  isPromoService: boolean
  promotionName?: string | null
  globalDiscountPercent?: number | null
  customNotes?: string | null
  giftCode?: string | null
  /** An offer from an email (checked by the reserve route): the desk honours it from this note. */
  emailOffer?: { name: string; code: string } | null
  couples?: { seat: 'booker' | 'companion'; companionName: string; bookerFirstName: string }
}): string {
  const parts: string[] = ['Reservado en línea']
  if (o.isPromoService && o.promotionName) {
    parts.push(`Promo: ${o.promotionName}`)
  } else if (o.globalDiscountPercent && o.globalDiscountPercent > 0) {
    parts.push(`Promo Online ${o.globalDiscountPercent}%`)
  }
  if (o.customNotes) parts.push(o.customNotes)
  if (o.giftCode) parts.push(`Gift card: ${o.giftCode}`)
  if (o.emailOffer) parts.push(`Oferta email: ${o.emailOffer.name} (${o.emailOffer.code})`)
  // The couples part is always last.
  if (o.couples) {
    const { seat, companionName, bookerFirstName } = o.couples
    if (seat === 'booker') {
      parts.push(`Cita en pareja con ${companionName}`)
    } else {
      parts.push(
        bookerFirstName
          ? `Acompañante: ${companionName} · cita en pareja de ${bookerFirstName}`
          : `Acompañante: ${companionName} · cita en pareja`,
      )
    }
  }
  return parts.join(' | ')
}
