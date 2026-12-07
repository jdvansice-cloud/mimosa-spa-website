// What happens after a gift card's WhatsApp message was tried: a delivery that
// fails is not silent. The buyer is told once, by email, with the card's link
// and the button to send it themselves. The send itself is in
// giftshop/fulfillment.ts (deliverOrder); the message in giftshop/whatsappMessage.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getRecentMessages } from '@/lib/booking/wati'
import { isEmailConfigured, sendEmail } from '@/lib/email/resend'
import { esc, whatsappNotArrivedEmail } from '@/lib/email/templates/giftcard'
import { getShopSettings } from '@/lib/giftshop/data'
import { giftForwardUrl } from '@/lib/giftshop/thankYou'
import { GIFT_WHATSAPP_TEMPLATE, isSpaSideWhatsappFailure, whatsappDeliveryOutcome } from '@/lib/giftshop/whatsappMessage'
import { SITE_URL } from '@/lib/nav'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** WATI is asked about a message for two days; after that the order stays as "sent". */
const ASK_FOR_MS = 48 * HOUR_MS
/** How many sent messages one run asks about, and how many unsent notices it sends. */
const ASK_PER_RUN = 40
const NOTICES_PER_RUN = 20
/**
 * How long one run goes on asking WATI. Each question may wait ten seconds
 * (lib/booking/wati.ts); when WATI is not answering, the run stops asking
 * after a minute so the cron's later passes still get their turn. What was
 * not asked is asked by the next run.
 */
const ASK_FOR_AT_MOST_MS = 60_000

/**
 * The delivery check of the gift card cron (it runs every 10 minutes, and only
 * while "Entrega por WhatsApp" is on).
 *
 * WATI taking a message is not the message arriving. For every order whose
 * message was sent in the last two days and is not known to have arrived, WATI
 * is asked what it holds for that number:
 *  - arrived (delivered, read): the order is marked, and not asked about again;
 *  - failed: the order goes back to "not sent" with WATI's reason, and the
 *    buyer is told by email, once (notifyWhatsappFailure);
 *  - anything else (on its way, not found, WATI did not answer): nothing changes.
 * A message is asked about on every run in its first hour, then once an hour.
 * A failure whose reason is not the recipient's number is also told to the spa
 * (alertSpaOfWhatsappFailure).
 *
 * It also sends the notice of any failure the buyer has not been told about
 * yet (the mail service refused it, or the run stopped before it went).
 */
export async function checkWhatsappDeliveries(
  supabase: SupabaseClient,
  now: Date
): Promise<{ delivered: number; failed: number; notices: number }> {
  const tally = { delivered: 0, failed: 0, notices: 0 }
  const at = now.getTime()

  const { data: sent, error: sentError } = await supabase
    .from('gc_orders')
    .select('id, order_number, recipient_phone, whatsapp_sent_at')
    .eq('status', 'fulfilled')
    .eq('delivery_whatsapp', true)
    .gte('whatsapp_sent_at', new Date(at - ASK_FOR_MS).toISOString())
    // A message sent a moment ago is asked about on the next run.
    .lte('whatsapp_sent_at', new Date(at - MINUTE_MS).toISOString())
    .is('whatsapp_delivered_at', null)
    .order('whatsapp_sent_at')
    .limit(ASK_PER_RUN)
  if (sentError) {
    console.error('gift card WhatsApp check: the sent messages could not be read (migration 20261207_gc_whatsapp_delivery applied?):', sentError.message)
  }

  const firstRunOfTheHour = now.getUTCMinutes() < 10
  const askingSince = Date.now()
  for (const order of sent ?? []) {
    const sentAt = order.whatsapp_sent_at as string | null
    const phone = order.recipient_phone as string | null
    if (!sentAt || !phone) continue
    if (at - new Date(sentAt).getTime() > HOUR_MS && !firstRunOfTheHour) continue
    if (Date.now() - askingSince > ASK_FOR_AT_MOST_MS) {
      console.error('gift card WhatsApp check: WATI is slow to answer, the rest is asked on the next run')
      break
    }

    const answer = await getRecentMessages(phone)
    if (!answer.ok) {
      console.error(`gift card WhatsApp check: WATI could not be asked about ${order.order_number}: ${answer.error}`)
      continue
    }
    const outcome = whatsappDeliveryOutcome(answer.items, { template: GIFT_WHATSAPP_TEMPLATE, sentAt })
    if (outcome.state === 'waiting') continue

    // Both writes hold only while the order still carries the send this run
    // read: staff may have pressed "Reenviar" in between.
    if (outcome.state === 'delivered') {
      const { data: marked, error } = await supabase
        .from('gc_orders')
        .update({ whatsapp_delivered_at: now.toISOString() })
        .eq('id', order.id)
        .eq('whatsapp_sent_at', sentAt)
        .select('id')
      if (error) console.error(`gift card WhatsApp check: ${order.order_number} arrived and could not be marked:`, error.message)
      else if (marked && marked.length > 0) tally.delivered++
      continue
    }

    const { data: failed, error } = await supabase
      .from('gc_orders')
      .update({ whatsapp_sent_at: null, whatsapp_error: outcome.reason })
      .eq('id', order.id)
      .eq('whatsapp_sent_at', sentAt)
      .select('id')
    if (error) {
      console.error(`gift card WhatsApp check: ${order.order_number} failed (${outcome.reason}) and could not be marked:`, error.message)
      continue
    }
    if (!failed || failed.length === 0) continue
    tally.failed++
    if ((await notifyWhatsappFailure(supabase, order.id as string)) === 'sent') tally.notices++
    await alertSpaOfWhatsappFailure(order.order_number as string, outcome.reason)
  }

  // Failures whose buyer has not been told yet.
  const { data: untold, error: untoldError } = await supabase
    .from('gc_orders')
    .select('id')
    .eq('status', 'fulfilled')
    .eq('delivery_whatsapp', true)
    .not('whatsapp_error', 'is', null)
    .is('whatsapp_failure_notified_at', null)
    .limit(NOTICES_PER_RUN)
  if (untoldError) {
    console.error('gift card WhatsApp check: the failures still to tell could not be read:', untoldError.message)
  }
  for (const order of untold ?? []) {
    if ((await notifyWhatsappFailure(supabase, order.id as string)) === 'sent') tally.notices++
  }

  return tally
}

/**
 * Emails the buyer that the WhatsApp of this order did not arrive. Once per
 * order, ever: the order is marked BEFORE the email goes, by the run that finds
 * it unmarked, and the mark is taken back when the mail service refuses the
 * email (a later run of the cron then sends it). A mark the database did not
 * take means no email: an email sent and never marked would go again on every
 * run.
 *
 * `not_needed`: the order keeps no failure, was already told, or has no buyer
 * address or no card yet. Never throws: a notice that cannot go must not fail
 * the delivery it follows.
 */
export async function notifyWhatsappFailure(
  supabase: SupabaseClient,
  orderId: string
): Promise<'sent' | 'not_needed' | 'not_sent'> {
  try {
    // `*`: the notice column comes with migration 20261207_gc_whatsapp_delivery,
    // and a read that names a missing column is refused whole.
    const { data: order, error: orderError } = await supabase
      .from('gc_orders')
      .select('*')
      .eq('id', orderId)
      .single()
    if (orderError || !order) {
      console.error(`the "WhatsApp did not arrive" notice of order ${orderId} was not sent, the order could not be read:`, orderError?.message ?? 'no row')
      return 'not_sent'
    }
    if (!order.whatsapp_error || order.whatsapp_failure_notified_at) return 'not_needed'
    if (!order.buyer_email || !order.gift_card_id) return 'not_needed'
    if (!isEmailConfigured()) return 'not_sent'

    const { data: card, error: cardError } = await supabase
      .from('gift_cards')
      .select('view_token')
      .eq('id', order.gift_card_id)
      .single()
    if (cardError || !card) {
      console.error(`the "WhatsApp did not arrive" notice of ${order.order_number} was not sent, its card could not be read:`, cardError?.message ?? 'no row')
      return 'not_sent'
    }
    if (!card.view_token) return 'not_needed'

    const { data: marked, error: markError } = await supabase
      .from('gc_orders')
      .update({ whatsapp_failure_notified_at: new Date().toISOString() })
      .eq('id', orderId)
      .is('whatsapp_failure_notified_at', null)
      .select('id')
    if (markError) {
      console.error(
        `the "WhatsApp did not arrive" notice of ${order.order_number} was not sent, the order could not be marked first (migration 20261207_gc_whatsapp_delivery applied?):`,
        markError.message
      )
      return 'not_sent'
    }
    // Another run marked it a moment ago, and sends it.
    if (!marked || marked.length === 0) return 'not_needed'

    const locale = order.locale === 'en' ? 'en' : 'es'
    const giftUrl = `${SITE_URL}/gift/${card.view_token}`
    const mail = whatsappNotArrivedEmail({
      locale,
      buyerName: order.buyer_name,
      recipientName: order.recipient_name,
      recipientPhone: order.recipient_phone,
      giftUrl,
      forwardUrl: giftForwardUrl(giftUrl, locale),
    })
    let refusal: string | null = null
    try {
      const sent = await sendEmail({ to: order.buyer_email, ...mail, kind: 'purchase' })
      if (!sent.ok) refusal = sent.error ?? 'refused'
    } catch (e) {
      refusal = e instanceof Error ? e.message : String(e)
    }
    if (refusal === null) return 'sent'

    console.error(`the "WhatsApp did not arrive" notice of ${order.order_number} was not accepted:`, refusal)
    const { error: unmarkError } = await supabase
      .from('gc_orders')
      .update({ whatsapp_failure_notified_at: null })
      .eq('id', orderId)
    if (unmarkError) {
      console.error(
        `the buyer of ${order.order_number} was NOT told that the WhatsApp did not arrive, and the order reads as if they were:`,
        unmarkError.message
      )
    }
    return 'not_sent'
  } catch (e) {
    console.error(`the "WhatsApp did not arrive" notice of order ${orderId} failed:`, e)
    return 'not_sent'
  }
}

/**
 * Tells the spa of a failure that is not about the recipient's number. Such a
 * reason may be the spa's own (WATI's session ended, Meta paused the template,
 * WATI did not answer), and then every gift after it fails the same way, while
 * each buyer is only told that their message did not arrive. One line in the
 * server log and one email to the address of the shop's staff notices, per
 * failed attempt. The card's link is in neither. Never throws.
 */
export async function alertSpaOfWhatsappFailure(orderNumber: string, reason: string): Promise<void> {
  if (!isSpaSideWhatsappFailure(reason)) return
  try {
    console.error(
      `ALERT: the WhatsApp of gift card order ${orderNumber} was not sent, and the reason is not the recipient's number ` +
        `(${reason}): other gifts by WhatsApp may be failing too`
    )
    const { notify_email: to } = await getShopSettings()
    if (!to || !isEmailConfigured()) return
    const sent = await sendEmail({
      to,
      subject: `WhatsApp de Gift Card no enviado (${orderNumber}): revisar WATI`,
      html:
        `<p>El WhatsApp del pedido ${esc(orderNumber)} no se pudo enviar.<br/>Motivo: ${esc(reason)}</p>` +
        `<p>El motivo no es el número de quien recibe. Puede ser WATI (sesión vencida, plantilla ` +
        `<code>${GIFT_WHATSAPP_TEMPLATE}</code> pausada por Meta, servicio caído), y en ese caso los demás regalos ` +
        `por WhatsApp también están fallando.</p>` +
        `<p>A quien compró se le avisa por correo, con el enlace de su tarjeta. Cuando esté resuelto, ` +
        `"Reenviar" en /admin/giftcards/orders lo intenta otra vez.</p>`,
    })
    if (!sent.ok) console.error(`the spa was not told by email of the failed WhatsApp of ${orderNumber}:`, sent.error)
  } catch (e) {
    console.error(`the spa was not told by email of the failed WhatsApp of ${orderNumber}:`, e)
  }
}
