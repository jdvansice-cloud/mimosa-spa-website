import type { BagGiftCard } from '@/lib/bag/store'

/** Maps bag gift cards to the POST /api/checkout `giftCards` payload (undefined/empty fields omitted). */
export function bagGiftCardsToCheckout(items: BagGiftCard[]) {
  return items.map(g => {
    // A treatment card sends what it holds and the total the bag showed: the
    // server prices the selection again and refuses it if that total moved.
    const out: Record<string, unknown> = g.selection
      ? { selection: g.selection, expectedTotalCents: g.amountCents, deliveryMethod: g.deliveryMethod }
      : { catalogItemId: g.catalogItemId, deliveryMethod: g.deliveryMethod }
    const set = (k: string, v: unknown) => { if (v !== undefined && v !== null && v !== '') out[k] = v }
    set('recipientName', g.recipientName)
    if (g.deliveryMethod === 'email') set('recipientEmail', g.recipientEmail)
    // A treatment card is never delivered by WhatsApp, so it never sends a phone.
    if (g.deliveryMethod === 'whatsapp' && !g.selection) set('recipientPhone', g.recipientPhone)
    set('designSlug', g.designSlug)
    set('message', g.message)
    set('deliveryDate', g.deliveryDate)
    return out
  })
}
