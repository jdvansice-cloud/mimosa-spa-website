import { usd } from '@/lib/money'

// Checkout's display totals follow the appointment's payment choice. Online:
// today's totals, a code or the online discount included, gift card balances
// paying the treatments. At the spa: only the gift cards are charged now, with
// no discount (the online discount applies only to paying online, owner
// 2026-12-09) and no code. The server prices the order again; these numbers
// are display only.

export type PayChoice = 'online' | 'spa'

export interface CheckoutTotalsInput {
  /** The appointment's payment choice; null when today's checkout runs (no appointment, or the panel off). */
  choice: PayChoice | null
  servicesNetCents: number
  itbmsCents: number
  giftCardsCents: number
  /** A campaign code's discount as the server previewed it; null with no code. */
  promoDiscountCents: number | null
  /** The online discount's percent while it is on; 0 when off. */
  onlineDiscountPercent: number
  /** What the applied gift cards hold, to pay the treatments online. */
  giftCardBalanceCents: number
}

export interface CheckoutTotals {
  discountCents: number
  discountKind: 'promo' | 'online' | null
  gcTenderCents: number
  /** The treatments with ITBMS when they are paid at the spa (shown, not charged now); else 0. */
  atSpaCents: number
  /** Charged now. */
  dueCents: number
}

export function checkoutTotals(i: CheckoutTotalsInput): CheckoutTotals {
  const servicesInclusive = i.servicesNetCents + i.itbmsCents
  if (i.choice === 'spa') {
    return { discountCents: 0, discountKind: null, gcTenderCents: 0, atSpaCents: servicesInclusive, dueCents: i.giftCardsCents }
  }
  // No code takes anything off a gift card: with no treatment paid now (gift
  // cards alone, e.g. right after booking at the spa) a code left in the page
  // counts for nothing, as the order sends none (checkoutOrderBody).
  const promoCents = servicesInclusive > 0 ? i.promoDiscountCents : null
  const autoDiscount = promoCents !== null ? 0 : Math.round((servicesInclusive * i.onlineDiscountPercent) / 100)
  const discountCents = promoCents ?? autoDiscount
  const orderTotal = Math.max(0, servicesInclusive + i.giftCardsCents - discountCents)
  const serviceDue = Math.max(0, servicesInclusive - discountCents)
  const gcTenderCents = Math.min(i.giftCardBalanceCents, serviceDue)
  return {
    discountCents,
    discountKind: promoCents !== null ? 'promo' : autoDiscount > 0 ? 'online' : null,
    gcTenderCents,
    atSpaCents: 0,
    dueCents: orderTotal - gcTenderCents,
  }
}

/** The one button: "Elige otra hora" (disabled), "Pagar $X", or with nothing to charge "Confirmar reserva". */
export function payButtonLabel(
  t: { dueCents: number; choice: PayChoice | null; needsNewTime: boolean },
  en: boolean,
): string {
  if (t.needsNewTime) return en ? 'Choose another time' : 'Elige otra hora'
  if (t.dueCents > 0) return en ? `Pay ${usd(t.dueCents)}` : `Pagar ${usd(t.dueCents)}`
  if (t.choice) return en ? 'Confirm booking' : 'Confirmar reserva'
  return en ? 'Complete order' : 'Completar pedido'
}
