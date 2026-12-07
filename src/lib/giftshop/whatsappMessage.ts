// The WhatsApp message that delivers a gift card. Its text lives in WATI, as a
// template Meta approved (docs/WATI_PLANTILLAS.md); the site sends only the
// three values below. One message for every kind of card: it states no amount,
// the recipient sees what the card holds when they open it.

/**
 * The template the message goes out under. Two were submitted with the same
 * values (`giftcard_entrega` and `giftcard_entrega_b`); this names the one in use.
 */
export const GIFT_WHATSAPP_TEMPLATE = 'giftcard_entrega'

const NAME_MAX = 60

/**
 * A name as the message shows it. A buyer typed it and the message leaves from
 * the spa's number, so it is kept to one short line, and a web address is
 * written so that WhatsApp does not turn it into a link.
 */
export function whatsappName(written: unknown): string {
  if (typeof written !== 'string') return ''
  const oneLine = written
    .replace(/:\/\//g, ' ')
    .replace(/(?<=[\p{L}\p{N}])\.(?=[\p{L}\p{N}])/gu, '. ')
    .replace(/\s+/g, ' ')
    .trim()
  // By character, not by UTF-16 unit: the cut never leaves half an emoji.
  return Array.from(oneLine).slice(0, NAME_MAX).join('').trimEnd()
}

/**
 * The template's values: who receives, who sends, and the card's link (the
 * button's address ends in `tarjeta`). Null when there is no recipient name:
 * a message that greets no one is not sent.
 */
export function giftWhatsappParameters(o: {
  recipientName: unknown
  buyerName: unknown
  viewToken: string
}): Array<{ name: string; value: string }> | null {
  const nombre = whatsappName(o.recipientName)
  if (!nombre) return null
  return [
    { name: 'nombre', value: nombre },
    { name: 'remitente', value: whatsappName(o.buyerName) || 'Alguien especial' },
    { name: 'tarjeta', value: o.viewToken },
  ]
}
