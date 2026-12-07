// What the admin list of online gift cards says about a card's WhatsApp
// delivery: waiting, sent, delivered or failed, with the reason in words staff
// can act on. Pure, so the list and its tests share it.

export interface WhatsappStateRow {
  delivery_whatsapp?: boolean | null
  whatsapp_sent_at?: string | null
  /** With `whatsapp_failure_notified_at`, from migration 20261207_gc_whatsapp_delivery: absent on a row read before it ran. */
  whatsapp_delivered_at?: string | null
  whatsapp_error?: string | null
  whatsapp_failure_notified_at?: string | null
}

/** The reasons the site and WATI write, in Spanish; any other is shown as written. */
const REASONS: Record<string, string> = {
  'not on WhatsApp': 'el número no tiene WhatsApp',
  'placeholder phone': 'el número no es válido',
  'no recipient name': 'falta el nombre de quien recibe',
  'Message undeliverable': 'WhatsApp no pudo entregarlo',
  'not delivered': 'WhatsApp no pudo entregarlo',
}

/**
 * Null for a card that did not ask for WhatsApp and was never sent one.
 * `mark` is the short sign of the list (next to the email's), `title` the full
 * sentence, `failed` whether it needs someone's attention.
 */
export function whatsappState(o: WhatsappStateRow): { mark: string; title: string; failed: boolean } | null {
  if (o.whatsapp_error) {
    const reason = REASONS[o.whatsapp_error] ?? o.whatsapp_error
    const told = o.whatsapp_failure_notified_at ? ' · se avisó al comprador' : ''
    return { mark: '💬✗', title: `WhatsApp no entregado: ${reason}${told}`, failed: true }
  }
  if (o.whatsapp_sent_at) {
    return o.whatsapp_delivered_at
      ? { mark: '💬✓✓', title: 'WhatsApp entregado', failed: false }
      : { mark: '💬✓', title: 'WhatsApp enviado', failed: false }
  }
  if (!o.delivery_whatsapp) return null
  return { mark: '💬—', title: 'WhatsApp pendiente de enviar', failed: false }
}
