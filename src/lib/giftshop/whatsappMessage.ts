// The WhatsApp message that delivers a gift card. Its text lives in WATI, as a
// template Meta approved (docs/WATI_PLANTILLAS.md); the site sends only the
// three values below. One message for every kind of card: it states no amount,
// the recipient sees what the card holds when they open it.

/**
 * The template the message goes out under, as it is named in WATI. Read back
 * from WATI on 7 Dec 2026: approved by Meta as Utility, Spanish, with the
 * values `nombre`, `remitente` and (in the button's link) `tarjeta`.
 */
export const GIFT_WHATSAPP_TEMPLATE = 'giftcard_entrega_b'

const NAME_MAX = 60

/**
 * A name as the message shows it. A buyer typed it and the message leaves from
 * the spa's number, so it is kept to one short line of plain text: no link, no
 * bold or italic, no phone number to tap. Ordinary names come out as written.
 */
export function whatsappName(written: unknown): string {
  if (typeof written !== 'string') return ''
  const plain = written
    // Look-alike letters and dots become the plain ones (a circled "o", a
    // full-width dot, an accent typed as a separate mark).
    .normalize('NFKC')
    // Invisible characters, which would keep a dot from being seen below.
    .replace(/\p{Cf}/gu, '')
    .replace(/\u3002/g, '.')
    .replace(/:\/\//g, ' ')
    // What WhatsApp reads as bold, strike and code; then italic.
    .replace(/[*~`]/g, '')
    .replace(/_/g, ' ')
    // Seven digits or more in a row, however they are spaced, are a phone number.
    .replace(/\+?\d[\d\s().-]{5,}\d/g, (run) => (run.replace(/\D/g, '').length >= 7 ? ' ' : run))
    // A dot right before a letter is how a web address is written; "J. Pérez" and "2.0" are left alone.
    .replace(/\.(?=\p{L})/gu, '. ')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
  // By character, not by UTF-16 unit: the cut never leaves half an emoji.
  return Array.from(plain).slice(0, NAME_MAX).join('').trimEnd()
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

/**
 * Why a send did not go out, or null when it did. "Accepted" is not enough:
 * WATI answers `result: true` for a number that is not on WhatsApp and says so
 * in `validWhatsAppNumber` (the message then fails). The reason of a refusal
 * is in `info` or `message`; `error` is the sender's own (lib/booking/wati.ts).
 */
export function whatsappSendFailure(res: {
  result?: unknown
  error?: string | null
  info?: string | null
  message?: string | null
  validWhatsAppNumber?: unknown
}): string | null {
  if (res?.result === true || res?.result === 'success') {
    return res.validWhatsAppNumber === false ? 'not on WhatsApp' : null
  }
  return String(res?.error || res?.info || res?.message || 'send failed').slice(0, 300)
}
