// Which emails a delivery pass sends. Pure, so the rule is testable:
//  - the buyer's receipt goes ONCE, at purchase, even when the gift is scheduled
//  - the gift goes to the recipient once it is due (now, or on the chosen date)

export interface DeliveryStamps {
  email_sent_at?: string | null
  receipt_sent_at?: string | null
}

export function deliveryPlan(
  order: DeliveryStamps,
  opts: {
    /** Purchase-time pass of a scheduled order: receipt now, gift on its date. */
    receiptOnly?: boolean
    /** Card bought through the bag: its receipt is the order's, sent once for the whole purchase. */
    orderLevelReceipt?: boolean
    /** Staff asked for a copy (admin "Reenviar" on a self-delivery card). */
    forceReceipt?: boolean
  } = {}
): { sendGift: boolean; sendReceipt: boolean } {
  // Before migration 20261201 the row has no receipt_sent_at key at all: fall
  // back to the old meaning (receipt travelled with the delivery email) so a
  // re-run never re-sends a receipt that already went out.
  const hasReceiptColumn = 'receipt_sent_at' in order
  const receiptSent = hasReceiptColumn ? !!order.receipt_sent_at : !!order.email_sent_at
  return {
    sendGift: !opts.receiptOnly && !order.email_sent_at,
    sendReceipt: !!opts.forceReceipt || (!receiptSent && !opts.orderLevelReceipt),
  }
}
