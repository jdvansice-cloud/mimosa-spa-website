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

/**
 * How long a gift's send waits for WATI. The order is marked as sent before
 * the message leaves; a send that waited for ever left it so, with nothing
 * sent and nobody told, when the server stopped the run.
 */
export const GIFT_WHATSAPP_TIMEOUT_MS = 10_000

/**
 * The reasons that say something about the recipient's number. Any other
 * reason may be the spa's own (WATI's session ended, Meta paused the template,
 * WATI did not answer), and then the gifts after it fail the same way.
 */
// ('not on WhatsApp' is no longer written: it stays for the orders that keep it.)
const NUMBER_REASONS = new Set(['not on WhatsApp', 'placeholder phone', 'Message undeliverable', 'not delivered'])
/** Whether the spa should look at this failure: its reason is not the number, nor the order's missing name. */
export function isSpaSideWhatsappFailure(reason: string): boolean {
  return !NUMBER_REASONS.has(reason) && reason !== 'no recipient name'
}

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
 * Why a send did not go out, or null when WATI took the message. The reason of
 * a refusal is in `info` or `message`; `error` is the sender's own
 * (lib/booking/wati.ts).
 *
 * A message WATI took is "sent", whatever `validWhatsAppNumber` says with it.
 * That flag is not what becomes of the message: on 7 and 8 Dec 2026 it was
 * `false` for two mobiles WATI had never written to, both gifts arrived, and
 * the site had already told both buyers they had not. What became of a message
 * is read from WATI afterwards (whatsappDeliveryOutcome, asked by the cron's
 * delivery check): only its FAILED is a failure.
 */
export function whatsappSendFailure(res: {
  result?: unknown
  error?: string | null
  info?: string | null
  message?: string | null
  /** WATI sends it; it decides nothing here (see above). */
  validWhatsAppNumber?: unknown
}): string | null {
  if (res?.result === true || res?.result === 'success') return null
  return String(res?.error || res?.info || res?.message || 'send failed').slice(0, 300)
}

/** How far a message's own time may be from the moment the order was marked as sent. */
const STAMPED_BEFORE_MS = 2 * 60_000
const STAMPED_AFTER_MS = 15 * 60_000

export type WhatsappDeliveryOutcome =
  | { state: 'delivered' }
  | { state: 'failed'; reason: string }
  | { state: 'waiting' }

/**
 * What became of a gift message, read from what WATI holds for the number (the
 * items of `getMessages`). A message carries no id the send answered with, so
 * it is found by its template (WATI names it, in quotes, in the event's
 * description) and its time: the first one stamped after the order was marked
 * as sent, within fifteen minutes; when none came after, the nearest one
 * stamped up to two minutes before (the two clocks may differ). Two cards to
 * the same phone, sent one after the other, each read their own message.
 *
 * Only an explicit FAILED is a failure. A message that is not there, a state
 * this does not know, an answer that is not a list: all of them are
 * `waiting`, which changes nothing. A buyer is never told that a gift which
 * arrived did not.
 */
export function whatsappDeliveryOutcome(
  items: unknown,
  o: { template: string; sentAt: string }
): WhatsappDeliveryOutcome {
  const sentAt = Date.parse(o.sentAt)
  if (!Array.isArray(items) || Number.isNaN(sentAt)) return { state: 'waiting' }

  const named = `"${o.template}"`
  let found: { item: Record<string, unknown>; after: boolean; gap: number } | null = null
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    if (item.eventType !== 'broadcastMessage') continue
    if (typeof item.eventDescription !== 'string' || !item.eventDescription.includes(named)) continue
    const created = typeof item.created === 'string' ? Date.parse(item.created) : NaN
    if (Number.isNaN(created)) continue
    const after = created >= sentAt
    const gap = Math.abs(created - sentAt)
    if (gap > (after ? STAMPED_AFTER_MS : STAMPED_BEFORE_MS)) continue
    // A message that followed the send is preferred to one stamped before it.
    if (!found || (after && !found.after) || (after === found.after && gap < found.gap)) {
      found = { item, after, gap }
    }
  }
  if (!found) return { state: 'waiting' }

  const status = String(found.item.statusString ?? '').toUpperCase()
  if (status === 'FAILED') {
    const detail = typeof found.item.failedDetail === 'string' ? found.item.failedDetail.trim() : ''
    return { state: 'failed', reason: (detail || 'not delivered').slice(0, 300) }
  }
  if (status === 'DELIVERED' || status === 'READ' || status === 'REPLIED') return { state: 'delivered' }
  return { state: 'waiting' }
}
