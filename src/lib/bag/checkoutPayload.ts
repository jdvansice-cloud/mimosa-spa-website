import type { BagGiftCard, BagSession } from '@/lib/bag/store'

export interface CheckoutOrderInput {
  locale: string
  /** The appointment paid in this order; null for gift cards alone (also right after a pay-at-the-spa booking). */
  session: BagSession | null
  clientId: number | null
  buyer: { name: string; email: string; phone: string; marketingOptIn: boolean }
  giftCards: BagGiftCard[]
  /** Numbers of the gift cards applied to pay the treatments. */
  redemptions: string[]
  promoCode?: string
}

/**
 * The POST /api/checkout body. A code and a gift card balance pay treatments
 * only (no code takes anything off a gift card), so an order of gift cards
 * alone carries neither: a code left over from the appointment — booked at the
 * spa a moment ago — would be refused (422) and stop the cards' payment.
 */
export function checkoutOrderBody(i: CheckoutOrderInput) {
  const s = i.session
  return {
    locale: i.locale,
    locationId: s?.locationId ?? 1,
    clientId: i.clientId ?? undefined,
    buyerName: i.buyer.name,
    buyerEmail: i.buyer.email,
    buyerPhone: i.buyer.phone || undefined,
    marketingOptIn: i.buyer.marketingOptIn,
    session: s
      ? {
          services: s.services.map(x => ({ sessionTypeId: x.sessionTypeId, isAddon: !!x.isAddon })),
          staffId: s.staffId,
          staffRequested: !!s.staffRequested,
          startDateTime: s.startDateTime,
          // A couples appointment is paid at the spa only: marked so the
          // paid-order route refuses it (checkout never offers it online).
          ...(s.couples ? { couples: true } : {}),
        }
      : null,
    giftCards: bagGiftCardsToCheckout(i.giftCards),
    redemptions: s ? i.redemptions.map(barcode => ({ barcode })) : [],
    promoCode: s ? i.promoCode : undefined,
    website: '',
  }
}

/** Maps bag gift cards to the POST /api/checkout `giftCards` payload (undefined/empty fields omitted). */
export function bagGiftCardsToCheckout(items: BagGiftCard[]) {
  return items.map(g => {
    // A treatment card sends what it holds and the total the bag showed: the
    // server prices the selection again and refuses it if that total moved.
    const out: Record<string, unknown> = g.selection
      ? { selection: g.selection, expectedTotalCents: g.amountCents, deliveryMethod: g.deliveryMethod }
      : { catalogItemId: g.catalogItemId, deliveryMethod: g.deliveryMethod }
    const set = (k: string, v: unknown) => { if (v !== undefined && v !== null && v !== '') out[k] = v }
    // A pick-up card sends its spa, and only a pick-up card does (a spa left from an earlier choice stays home).
    if (g.deliveryMethod === 'pickup') set('pickupConfigId', g.gcPickupConfigId)
    set('recipientName', g.recipientName)
    if (g.deliveryMethod === 'email') set('recipientEmail', g.recipientEmail)
    if (g.deliveryMethod === 'whatsapp') set('recipientPhone', g.recipientPhone)
    set('designSlug', g.designSlug)
    set('message', g.message)
    set('fromName', g.fromName)
    // A pick-up card has no send day.
    if (g.deliveryMethod !== 'pickup') set('deliveryDate', g.deliveryDate)
    return out
  })
}
