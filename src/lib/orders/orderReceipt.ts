// One receipt per purchase. Builds the receipt data from the paid order (or
// from a single standalone gift-card order) and, for bag orders, sends it once
// every card of the order has been issued.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { LoadedOrder } from './pipeline'
import { sendEmail, isEmailConfigured } from '@/lib/email/resend'
import { requireShopSettings } from '@/lib/giftshop/data'
import {
  orderReceiptEmail,
  type OrderReceiptData,
  type ReceiptCardLine,
  type ReceiptPayment,
} from '@/lib/email/templates/orderReceipt'
import { esc } from '@/lib/email/templates/giftcard'
import { paymentSummary } from '@/lib/giftshop/paymentSummary'
import { cardValueLine, discountLine, giftForwardUrl, isSelfDelivery, longDateLabel } from '@/lib/giftshop/thankYou'
import { positionInPurchase } from '@/lib/giftshop/cardNumbering'
import { validityMonthLabel } from '@/lib/giftshop/validity'
import { SITE_URL } from '@/lib/nav'
import { usd, usdWhole } from '@/lib/money'
import { collapseTreatmentNames, formatTreatmentLine, formatTreatmentNames } from '@/lib/giftcards/treatments'

type Locale = 'es' | 'en'

/** "$50" for whole amounts, "$53.50" otherwise — a card's value. */
export const valueLabel = usdWhole
/** "$50.00" — money in totals and payments. */
export const moneyLabel = usd

/** Purchase date and time in Panama, e.g. "1 de diciembre de 2026, 12:19 p. m.". */
export function purchaseDateLabel(iso: string, locale: Locale): string {
  const d = new Date(iso)
  return d.toLocaleString(locale === 'en' ? 'en-US' : 'es-PA', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Panama',
  })
}

/** The gc_orders fields a receipt line needs. */
export interface ReceiptChild {
  order_number: string
  item_name: string | null
  recipient_name: string
  recipient_email: string | null
  recipient_phone: string | null
  delivery_email: boolean
  delivery_whatsapp: boolean
  scheduled_send_at: string | null
  total_cents: number
  base_amount_cents: number
  itbms_cents: number | null
  face_value_cents?: number | null
  /** A treatment card: its treatments, a quantity as repetition. */
  treatment_names?: string[] | null
  gift_card_id: string | null
}

export interface ReceiptCard {
  view_token: string | null
  serial: string | null
}

/** How and when the card reaches its recipient, as a receipt line. */
export function deliveryLine(c: ReceiptChild, locale: Locale, now: Date): string {
  const en = locale === 'en'
  if (isSelfDelivery(c)) return en ? 'you deliver it yourself' : 'la entregas tú'
  const channel = c.delivery_email
    ? { es: 'por correo a', en: 'by email to', contact: c.recipient_email ?? '' }
    : { es: 'por WhatsApp al', en: 'by WhatsApp to', contact: c.recipient_phone ? `+${c.recipient_phone}` : '' }
  const scheduled = !!c.scheduled_send_at && new Date(c.scheduled_send_at) > now
  if (scheduled) {
    const when = longDateLabel(c.scheduled_send_at!, locale)
    return en
      ? `will be sent ${channel.en} ${channel.contact} on ${when}`
      : `se enviará ${channel.es} ${channel.contact} el ${when}`
  }
  return en ? `sent ${channel.en} ${channel.contact}` : `enviada ${channel.es} ${channel.contact}`
}

function cardLine(
  child: ReceiptChild,
  card: ReceiptCard | undefined,
  locale: Locale,
  siteUrl: string,
  now: Date,
  fallbackName: string
): ReceiptCardLine {
  const giftUrl = card?.view_token ? `${siteUrl}/gift/${card.view_token}` : null
  const treatments = collapseTreatmentNames(child.treatment_names).map(formatTreatmentLine)
  return {
    kind: 'gift_card',
    name: child.item_name || fallbackName,
    recipientName: child.recipient_name,
    valueLabel: valueLabel(child.face_value_cents ?? child.total_cents),
    paidLine: discountLine({
      faceValueCents: child.face_value_cents,
      baseAmountCents: child.base_amount_cents,
      totalCents: child.total_cents,
      itbmsCents: child.itbms_cents ?? 0,
      locale,
    }),
    // A treatment card: the value put on it and what it holds. No ITBMS line.
    ...(treatments.length
      ? { treatments, valueLine: cardValueLine(child.face_value_cents ?? child.total_cents, locale) }
      : {}),
    deliveryLine: deliveryLine(child, locale, now),
    serial: card?.serial ?? null,
    giftUrl,
    whatsappForwardUrl: giftUrl ? giftForwardUrl(giftUrl, locale) : null,
  }
}

function cardPayment(
  method: string | null | undefined,
  auth: string | null | undefined,
  tpt: string | null | undefined,
  amountCents: number,
  locale: Locale
): ReceiptPayment {
  const en = locale === 'en'
  const { brand, last4 } = paymentSummary(method)
  const name = brand ?? (en ? 'Card' : 'Tarjeta')
  return {
    method: last4 && brand !== 'Yappy' ? `${name} ${en ? 'ending in' : 'terminada en'} ${last4}` : name,
    amountLabel: moneyLabel(amountCents),
    authorization: auth || null,
    transactionId: tpt || null,
  }
}

/** Receipt for a bag order: every line of the order, cards matched to their child rows. */
export function buildOrderReceiptData(input: {
  loaded: LoadedOrder
  /** Bag children, any order; matched by `<order_number>-G<n>`. */
  children: ReceiptChild[]
  /** gift_cards rows by id. */
  cards: Map<string, ReceiptCard>
  bonusLabels?: string[]
  siteUrl: string
  now: Date
}): OrderReceiptData {
  const { loaded, children, cards, siteUrl, now } = input
  const { order, items, payments } = loaded
  const locale: Locale = order.locale === 'en' ? 'en' : 'es'
  const en = locale === 'en'
  const byNumber = new Map(children.map(c => [c.order_number, c]))

  // Several cards on one receipt are numbered ("Gift card 1 de 2"), so two
  // cards for the same person do not read as the same card listed twice.
  const gcTotal = items.filter(i => i.item_type === 'gift_card').length
  let gcIndex = 0
  const lines: OrderReceiptData['lines'] = items.map(item => {
    if (item.item_type === 'gift_card') {
      const child = byNumber.get(`${order.order_number}-G${++gcIndex}`)
      const position = positionInPurchase(gcIndex - 1, gcTotal)
      if (child) {
        return {
          ...cardLine(child, child.gift_card_id ? cards.get(child.gift_card_id) : undefined, locale, siteUrl, now, item.name_es),
          position,
        }
      }
      // Child not created yet: still list what was bought, without links.
      return {
        kind: 'gift_card',
        name: (en ? item.name_en : null) || item.name_es,
        recipientName: item.gc_recipient_name ?? order.buyer_name ?? '',
        valueLabel: valueLabel(item.gc_face_value_cents ?? item.total_cents),
        deliveryLine: en ? 'being prepared' : 'en preparación',
        position,
      }
    }
    return {
      kind: 'service',
      name: (en ? item.name_en : null) || item.name_es,
      detail: item.appointment_start
        ? new Date(`${item.appointment_start}`).toLocaleString(en ? 'en-US' : 'es-PA', {
            day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
          })
        : null,
      amountLabel: moneyLabel(item.total_cents),
    }
  })

  const receiptPayments: ReceiptPayment[] = payments
    .filter(p => p.status !== 'failed' && p.status !== 'voided' && p.amount_cents > 0)
    .map(p => {
      if (p.kind === 'tilopay') {
        return cardPayment(p.tilopay_method, p.tilopay_auth, p.tilopay_tpt, p.amount_cents, locale)
      }
      if (p.kind === 'gift_card') {
        const code = (p.gc_barcode ?? '').slice(-4)
        return { method: `Gift card ····${code}`, amountLabel: moneyLabel(p.amount_cents) }
      }
      return { method: en ? 'Pay at the spa' : 'Pago en el spa', amountLabel: moneyLabel(p.amount_cents) }
    })

  // A gift card is a value: its receipt shows no ITBMS (owner, 4 Dec 2026).
  // Only the tax of services bought in the same purchase is listed.
  const serviceTaxCents = items.filter(i => i.item_type !== 'gift_card').reduce((s, i) => s + (i.tax_cents ?? 0), 0)
  const hasAdjustments = order.discount_cents > 0 || serviceTaxCents > 0
  return {
    locale,
    orderNumber: order.order_number,
    dateLabel: purchaseDateLabel(order.captured_at ?? now.toISOString(), locale),
    buyerName: order.buyer_name || (en ? 'there' : 'Mimosa'),
    buyerEmail: order.buyer_email ?? '',
    lines,
    subtotalLabel: hasAdjustments ? moneyLabel(order.subtotal_cents) : null,
    discountLabel:
      order.discount_cents > 0
        ? `−${moneyLabel(order.discount_cents)}${order.promo_code ? ` (${order.promo_code})` : ''}`
        : null,
    taxLabel: serviceTaxCents > 0 ? moneyLabel(serviceTaxCents) : null,
    totalLabel: moneyLabel(order.total_cents),
    payments: receiptPayments,
    bonusLabels: input.bonusLabels ?? [],
  }
}

/** Receipt for one standalone gift-card order (the shop without the bag). */
export function buildSingleCardReceiptData(input: {
  order: ReceiptChild & {
    buyer_name: string | null
    buyer_email: string
    locale: string | null
    paid_at?: string | null
    created_at?: string | null
    tilopay_method?: string | null
    tilopay_auth?: string | null
    tilopay_tpt?: string | null
  }
  card: ReceiptCard
  bonusLabel?: string | null
  siteUrl: string
  now: Date
}): OrderReceiptData {
  const { order, card, siteUrl, now } = input
  const locale: Locale = order.locale === 'en' ? 'en' : 'es'
  const en = locale === 'en'
  return {
    locale,
    orderNumber: order.order_number,
    dateLabel: purchaseDateLabel(order.paid_at ?? order.created_at ?? now.toISOString(), locale),
    buyerName: order.buyer_name || (en ? 'there' : 'Mimosa'),
    buyerEmail: order.buyer_email,
    lines: [cardLine(order, card, locale, siteUrl, now, 'Gift Card')],
    // One gift card: the total paid, no subtotal and no ITBMS line.
    subtotalLabel: null,
    discountLabel: null,
    taxLabel: null,
    totalLabel: moneyLabel(order.total_cents),
    payments: [cardPayment(order.tilopay_method, order.tilopay_auth, order.tilopay_tpt, order.total_cents, locale)],
    bonusLabels: input.bonusLabel ? [input.bonusLabel] : [],
  }
}

/**
 * A card as the staff notice of a sale lists it. "Gift Card $100" already says
 * what it is worth; a card whose name does not (an experience, or a Privilege
 * card worth more than its name) gets its value added.
 */
export function noticeCardLabel(name: string | null | undefined, valueCents: number): string {
  const label = name || 'Gift Card'
  const value = valueLabel(valueCents)
  return label.split(/\s+/).includes(value) ? label : `${label} (vale ${value})`
}

/** One card of the staff notice, as plain text; the caller escapes it. */
export function noticeCardLine(child: ReceiptChild, card: ReceiptCard | undefined): string {
  const treatments = formatTreatmentNames(child.treatment_names)
  return `${noticeCardLabel(child.item_name, child.face_value_cents ?? child.total_cents)} → ${child.recipient_name} (${card?.serial ?? 's/n'})${treatments ? `: ${treatments}` : ''}`
}

export type OrderReceiptOutcome =
  | { sent: true }
  | { sent: false; reason: 'no_gift_cards' | 'not_ready' | 'already_sent' | 'email_off' | 'no_buyer_email' | 'send_failed' }

/**
 * Send the purchase receipt of a bag order to its buyer, once. "Sent" is
 * stamped on the order's gift-card rows (gc_orders.receipt_sent_at), so a
 * re-run — callback replay, cron resume — never sends it twice. Not ready
 * until every card of the order exists and none is still paid (the card engine
 * has not finished it), nor while the shop settings (the staff notice's
 * address), the cards or their bonus cards cannot be read; the orders cron
 * retries after that.
 */
export async function sendOrderReceipt(
  supabase: SupabaseClient,
  loaded: LoadedOrder,
  opts: { force?: boolean } = {}
): Promise<OrderReceiptOutcome> {
  const { order, items } = loaded
  const gcItems = items.filter(i => i.item_type === 'gift_card')
  if (gcItems.length === 0) return { sent: false, reason: 'no_gift_cards' }
  if (!order.buyer_email) return { sent: false, reason: 'no_buyer_email' }
  if (!isEmailConfigured()) return { sent: false, reason: 'email_off' }

  const prefix = `${order.order_number}-G`.replace(/[\\%_]/g, c => `\\${c}`)
  const { data: rows, error } = await supabase
    .from('gc_orders')
    .select('*')
    .like('order_number', `${prefix}%`)
  if (error) {
    console.error('order receipt: children query failed', order.order_number, error.message)
    return { sent: false, reason: 'not_ready' }
  }
  const children = (rows ?? []) as Array<
    ReceiptChild & { id: string; status?: string | null; receipt_sent_at?: string | null; bonus_card_id?: string | null }
  >
  if (children.length < gcItems.length || children.some(c => !c.gift_card_id)) {
    return { sent: false, reason: 'not_ready' }
  }
  // A card that is still paid is one the card engine has not finished: it has
  // its number, but its bonus card may not be settled yet (a run that cannot
  // settle it stops there and leaves the card paid). This receipt is the only
  // place the buyer is told about that bonus card, so it waits for the card.
  // The test is "paid", not "anything but finished", so that the wait always
  // has a run coming to end it: paid is exactly what the gift card cron runs
  // again, every time, until the card is finished. A card in any other state
  // is one no run will change, and it does not hold the receipt.
  if (children.some(c => c.status === 'paid')) {
    return { sent: false, reason: 'not_ready' }
  }
  if (!opts.force && children.every(c => !!c.receipt_sent_at)) {
    return { sent: false, reason: 'already_sent' }
  }

  // The staff notice goes out with the receipt, once, to an address kept in the
  // shop settings. When they cannot be read nothing is sent and nothing is
  // marked (the defaults have no address, and the notice would never follow):
  // the orders cron sends both on its next run.
  const settings = await requireShopSettings().catch((e: unknown) => {
    console.error('order receipt: held for', order.order_number, '-', e instanceof Error ? e.message : e)
    return null
  })
  if (!settings) return { sent: false, reason: 'not_ready' }

  // The receipt is where the buyer gets each card's code and its link, and it
  // goes once. A read the database did not answer, or one that leaves out a
  // card the purchase names, is not "these cards have no code": nothing is sent
  // and nothing is marked, and the cron sends the receipt on its next run.
  const cardIds = children.map(c => c.gift_card_id).filter((x): x is string => !!x)
  const { data: cardRows, error: cardsError } = await supabase
    .from('gift_cards')
    .select('id, view_token, serial')
    .in('id', cardIds)
  const cards = new Map<string, ReceiptCard>((cardRows ?? []).map(c => [c.id as string, c as ReceiptCard]))
  if (cardsError || cardIds.some(id => !cards.has(id))) {
    console.error(
      'order receipt: held for', order.order_number, '- its cards could not be read:',
      cardsError?.message ?? 'a card is missing from the answer'
    )
    return { sent: false, reason: 'not_ready' }
  }

  const locale: Locale = order.locale === 'en' ? 'en' : 'es'
  const bonusIds = children.map(c => c.bonus_card_id).filter((x): x is string => !!x)
  const bonusLabels: string[] = []
  // The receipt is the only place the buyer is told about the bonus cards the
  // purchase earned (a card bought through the bag sends no receipt of its
  // own). "None of its cards earned one" is an answer, and nothing is asked. A
  // read the database did not answer, or one that leaves out a bonus card the
  // purchase names, is not: the receipt is held like the reads above.
  if (bonusIds.length > 0) {
    const { data: bonuses, error: bonusError } = await supabase
      .from('bonus_cards')
      .select('id, amount_cents, expires_at, serial')
      .in('id', bonusIds)
    const answered = new Set((bonuses ?? []).map(b => b.id as string))
    if (bonusError || bonusIds.some(id => !answered.has(id))) {
      console.error(
        'order receipt: held for', order.order_number, '- its bonus cards could not be read:',
        bonusError?.message ?? 'a bonus card is missing from the answer'
      )
      return { sent: false, reason: 'not_ready' }
    }
    for (const b of bonuses ?? []) {
      bonusLabels.push(
        locale === 'en'
          ? `Your purchase earned a $${(b.amount_cents / 100).toFixed(0)} bonus card (${b.serial}), valid until ${validityMonthLabel(b.expires_at, 'en')}.`
          : `Tu compra ganó una bonus card de $${(b.amount_cents / 100).toFixed(0)} (${b.serial}), válida hasta ${validityMonthLabel(b.expires_at)}.`
      )
    }
  }

  const data = buildOrderReceiptData({ loaded, children, cards, bonusLabels, siteUrl: SITE_URL, now: new Date() })
  const sent = await sendEmail({ to: order.buyer_email, ...orderReceiptEmail(data), kind: 'purchase' })
  if (!sent.ok) {
    console.error(`order receipt for ${order.order_number} was not accepted:`, sent.error)
    return { sent: false, reason: 'send_failed' }
  }

  const { error: stampErr } = await supabase
    .from('gc_orders')
    .update({ receipt_sent_at: new Date().toISOString() })
    .in('id', children.map(c => c.id))
  if (stampErr) {
    console.error('order receipt: receipt_sent_at not stamped (migration 20261201 applied?):', stampErr.message)
  }

  // Internal notice: one per purchase, listing every card.
  if (settings.notify_email) {
    const list = children
      .map(c => esc(noticeCardLine(c, cards.get(c.gift_card_id ?? ''))))
      .join('<br/>')
    await sendEmail({
      to: settings.notify_email,
      subject: `Venta online ${order.order_number}: ${children.length} gift card${children.length === 1 ? '' : 's'} · ${moneyLabel(order.total_cents)}`,
      html: `<p>Comprador: ${esc(order.buyer_email)}<br/>${list}</p>`,
    })
  }
  return { sent: true }
}
