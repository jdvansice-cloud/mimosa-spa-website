import { paymentChoices, type PaymentChoices } from './paymentChoices'

// The bag's button and checkout's title, from the appointment's payment
// choices. While services are not paid online every appointment is paid at
// the spa: "Pagar" and a bare total read as a card payment now, and visitors
// left there (Dec 10 2026, site bookings ~13% → ~4% of booking visits).

/** The checkout settings the rules read (/api/checkout/config). */
export interface CheckoutRulesConfig {
  enabled: boolean
  servicesEnabled?: boolean
  allowPayAtSpa?: boolean
  peakPrepayRequired?: boolean
  peakDays?: number[]
}

/**
 * The appointment's payment choices, filled in as checkout fills them; settings
 * not read yet count as online payment off. A couples appointment is always
 * paid at the spa (the bag and checkout both read it here, so they agree).
 */
export function choicesFor(
  session: { startDateTime: string; promotionId?: string; couples?: unknown },
  config: CheckoutRulesConfig | null,
): PaymentChoices {
  return paymentChoices({
    checkoutEnabled: !!config?.enabled,
    servicesEnabled: !!config?.servicesEnabled,
    allowPayAtSpa: config?.allowPayAtSpa ?? true,
    peakPrepayRequired: !!config?.peakPrepayRequired,
    peakDays: config?.peakDays ?? [5, 6, 0],
    appointmentDate: session.startDateTime.slice(0, 10),
    isPromotion: !!session.promotionId,
    isCouples: !!session.couples,
  })
}

export interface BagWording {
  title: string
  button: string
  /** The line under the total, and under the sign-in's own line. */
  note: string | null
  totalLabel: string
}

/** `choices` null: no appointment in the bag (or the booking panel is off). */
export function bagWording(i: { choices: PaymentChoices | null; giftCards: number }, en: boolean): BagWording {
  const c = i.choices
  const cards = i.giftCards > 0
  if (!c || !c.spa) {
    const paid = en ? 'Checkout' : 'Pagar'
    return { title: paid, button: paid, note: null, totalLabel: 'Total' }
  }
  if (cards) {
    return {
      title: en ? 'Book and pay' : 'Reservar y pagar',
      button: en ? 'Continue' : 'Continuar',
      note: c.online
        ? en
          ? 'Gift cards are paid online now; the appointment, online or at the spa.'
          : 'Las gift cards se pagan ahora en línea; la cita, en línea o en el spa.'
        : en
          ? 'You pay for the appointment at the spa; only the gift cards are charged now.'
          : 'La cita la pagas en el spa; ahora solo se cobran las gift cards.',
      totalLabel: 'Total',
    }
  }
  const book = en ? 'Book' : 'Reservar'
  if (c.online) {
    return {
      title: book,
      button: book,
      note: en ? 'Next you choose: pay online or at the spa.' : 'En el siguiente paso eliges: pagar en línea o en el spa.',
      totalLabel: 'Total',
    }
  }
  return {
    title: book,
    button: book,
    note: en ? 'You pay at the spa. Nothing is charged now.' : 'Pagas en el spa. No se cobra nada ahora.',
    totalLabel: en ? 'Total at the spa' : 'Total en el spa',
  }
}
