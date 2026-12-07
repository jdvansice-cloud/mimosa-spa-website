// What happens after a gift card's WhatsApp message was tried: a delivery that
// fails is not silent. The buyer is told once, by email, with the card's link
// and the button to send it themselves. The send itself is in
// giftshop/fulfillment.ts (deliverOrder); the message in giftshop/whatsappMessage.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isEmailConfigured, sendEmail } from '@/lib/email/resend'
import { whatsappNotArrivedEmail } from '@/lib/email/templates/giftcard'
import { giftForwardUrl } from '@/lib/giftshop/thankYou'
import { SITE_URL } from '@/lib/nav'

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
