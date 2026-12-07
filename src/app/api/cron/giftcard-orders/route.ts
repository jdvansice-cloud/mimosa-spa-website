import { NextRequest, NextResponse } from 'next/server'
import { giftshopAdminClient, getShopSettings } from '@/lib/giftshop/data'
import { fulfillOrder, deliverOrder } from '@/lib/giftshop/fulfillment'
import { checkWhatsappDeliveries } from '@/lib/giftshop/whatsappDelivery'
import {
  RECOVERY_GRACE_MS,
  pendingGiftCardOrderIds,
  recoverGiftCardOrderPayment,
  recoverPendingPayments,
} from '@/lib/orders/paymentRecovery'
import { recoveryServices } from '@/lib/orders/paymentRecoveryServices'
import { SITE_URL } from '@/lib/nav'

/**
 * How many day-old unpaid orders one run looks at and abandons, oldest first.
 * Every one of them reached Tilopay, so each costs a question to Tilopay.
 * Whatever is left is looked at by the next runs.
 */
const ABANDON_PER_RUN = 25

// Its passes wait for other services (Tilopay, Mindbody, and WATI up to ten
// seconds a message): the run is given the time the other heavy crons have.
export const maxDuration = 300

// Reconciliation cron for the online gift-card shop:
// (a) complete stuck paid orders, (b) send due scheduled deliveries,
// (c) retry failed Mindbody registrations, (d) expire abandoned orders,
// (f) send the WhatsApp deliveries that are waiting, (i) ask WATI what became
// of the ones sent and tell the buyer of one that failed,
// (g) ask Tilopay about pending orders that may have been paid after all,
// (h) report finished orders whose Mindbody sale has an unknown outcome.
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = giftshopAdminClient()
  const now = Date.now()
  const summary = {
    refulfilled: 0, scheduledSent: 0, whatsappSent: 0, whatsappDelivered: 0, whatsappFailed: 0, whatsappNotices: 0,
    mindbodyRetried: 0, abandoned: 0, flagged: 0,
    saleOutcomeUnknown: 0,
    paymentsChecked: 0, paymentsRecovered: 0, paymentsNeedReview: 0, paymentChecksFailed: 0,
  }

  // (g) charged but unfinished: a pending order Tilopay may have been paid for
  // (the buyer never came back, or the redirect was rejected). Tilopay is asked
  // directly; a paid order is completed here, anything else it approved is
  // emailed to staff once. See lib/payments/reconcile.ts.
  const recovery = recoveryServices(SITE_URL || request.nextUrl.origin)
  const recoverOne = (id: string) =>
    recoverGiftCardOrderPayment(supabase, id, recovery, { graceMs: RECOVERY_GRACE_MS })
  const addTally = (t: Awaited<ReturnType<typeof recoverPendingPayments>>) => {
    summary.paymentsChecked += t.checked
    summary.paymentsRecovered += t.recovered
    summary.paymentsNeedReview += t.needReview
    summary.paymentChecksFailed += t.failed
  }
  try {
    addTally(await recoverPendingPayments(await pendingGiftCardOrderIds(supabase, new Date(now)), recoverOne))
  } catch (e) {
    console.error('cron payment recovery pass failed', e)
  }

  // (a) paid > 5 min and not fulfilled → re-run pipeline
  const fiveMinAgo = new Date(now - 5 * 60 * 1000).toISOString()
  const { data: stuck } = await supabase
    .from('gc_orders')
    .select('id')
    .eq('status', 'paid')
    .lte('paid_at', fiveMinAgo)
    .limit(25)
  for (const o of stuck || []) {
    try {
      await fulfillOrder(o.id)
      summary.refulfilled++
    } catch (e) {
      console.error('cron fulfill failed', o.id, e)
    }
  }

  // (b) scheduled deliveries now due (fulfilled but never emailed)
  const { data: due } = await supabase
    .from('gc_orders')
    .select('id')
    .eq('status', 'fulfilled')
    .is('email_sent_at', null)
    .lte('scheduled_send_at', new Date(now).toISOString())
    .limit(25)
  for (const o of due || []) {
    try {
      await deliverOrder(o.id)
      summary.scheduledSent++
    } catch (e) {
      console.error('cron delivery failed', o.id, e)
    }
  }

  // (f) WhatsApp deliveries that were waiting for the template approval:
  // exactly one automatic attempt per order once the setting is on. A failed
  // attempt writes whatsapp_error, the buyer is emailed the card's link with
  // the forward button, and the order is left for staff in
  // /admin/giftcards/orders ("Reenviar" tries again).
  const settings = await getShopSettings()
  if (settings.whatsapp_delivery_enabled) {
    const nowIso = new Date(now).toISOString()
    const { data: waPending } = await supabase
      .from('gc_orders')
      .select('id')
      .eq('status', 'fulfilled')
      .eq('delivery_whatsapp', true)
      .not('recipient_phone', 'is', null)
      .is('whatsapp_sent_at', null)
      .is('whatsapp_error', null)
      .or(`scheduled_send_at.is.null,scheduled_send_at.lte.${nowIso}`)
      .limit(20)
    for (const o of waPending || []) {
      try {
        await deliverOrder(o.id)
        summary.whatsappSent++
      } catch (e) {
        console.error('cron whatsapp delivery failed', o.id, e)
      }
    }

    // (i) what became of the messages already sent: WATI is asked. One that
    // arrived is marked; one that failed is kept with its reason and the buyer
    // is told once by email (lib/giftshop/whatsappDelivery.ts).
    try {
      const checked = await checkWhatsappDeliveries(supabase, new Date(now))
      summary.whatsappDelivered = checked.delivered
      summary.whatsappFailed = checked.failed
      summary.whatsappNotices = checked.notices
    } catch (e) {
      console.error('cron whatsapp delivery check failed', e)
    }
  }

  // (c) retry failed Mindbody registrations (≤5 attempts) via full pipeline.
  // The order is NOT marked as waiting here first. That used to strand it: a
  // run that then could not read the order stopped, the order stayed waiting,
  // and no pass looks at a finished order that is waiting. The engine takes the
  // sale itself, once it has read the order and is about to post, so until then
  // the order stays failed and the next run finds it here again.
  const { data: mbFailed } = await supabase
    .from('gc_orders')
    .select('id')
    .eq('status', 'fulfilled')
    .eq('mindbody_status', 'failed')
    .lt('mindbody_attempts', 5)
    .limit(10)
  for (const o of mbFailed || []) {
    try {
      await fulfillOrder(o.id, undefined, { retryFailedSale: true })
      summary.mindbodyRetried++
    } catch (e) {
      console.error('cron mindbody retry failed', o.id, e)
    }
  }

  // (d) pending > 24h → abandoned, after one last look at Tilopay: an order
  // that turns out paid is completed and no longer matches the update below.
  const dayAgo = new Date(now - 24 * 3600 * 1000).toISOString()
  const { data: closing, error: closingError } = await supabase
    .from('gc_orders')
    .select('id, order_number')
    .eq('status', 'pending')
    .lte('created_at', dayAgo)
    .order('created_at')
    .limit(ABANDON_PER_RUN)
  // A list that was not answered is not "no order to look at": nothing is
  // abandoned on this run, and the next one reads the list again.
  if (closingError) {
    console.error(
      'cron gift card orders: nothing was abandoned on this run, the orders to abandon could not be read:',
      closingError.message
    )
  }
  // By id: the orders listed above and no other, each after its last look.
  let abandoning: string[] = []
  if (closing && closing.length > 0) {
    try {
      const lastLook = await recoverPendingPayments(closing.map((o) => o.id as string), recoverOne)
      addTally(lastLook)
      const numbers = (orders: typeof closing) => orders.map((o) => o.order_number).join(', ')
      // An order whose own last look stopped before it learned anything (the
      // order could not be read) is not abandoned on this run: it stays as it
      // is, and the next run looks again.
      const threw = closing.filter((o) => lastLook.threw.includes(o.id as string))
      if (threw.length > 0) {
        console.error(
          'cron gift card orders: not abandoned on this run, their last payment check could not be made (the next run looks again):',
          numbers(threw)
        )
      }
      // Nor is one the pass did not get to: it stops when its time is spent,
      // or when Tilopay fails to answer twice in a row.
      const looked = (o: (typeof closing)[number]) => lastLook.outcomes[o.id as string] !== undefined
      const notReached = closing.filter((o) => !looked(o) && !threw.includes(o))
      if (notReached.length > 0) {
        console.error(
          'cron gift card orders: not abandoned on this run, the last payment check stopped before it got to them (the next run looks again):',
          numbers(notReached)
        )
      }
      abandoning = closing.filter(looked).map((o) => o.id as string)
    } catch (e) {
      console.error('cron gift card orders: nothing was abandoned on this run, the last payment check before abandoning failed', e)
    }
  }
  if (abandoning.length > 0) {
    // Still guarded by status, so one that was just completed is not abandoned.
    const { data: old } = await supabase
      .from('gc_orders')
      .update({ status: 'abandoned', updated_at: new Date().toISOString() })
      .in('id', abandoning)
      .eq('status', 'pending')
      .select('id')
    summary.abandoned = old?.length ?? 0
  }

  // (e) flag paid > 1h unfulfilled (should never happen after (a))
  const hourAgo = new Date(now - 3600 * 1000).toISOString()
  const { count } = await supabase
    .from('gc_orders')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'paid')
    .lte('paid_at', hourAgo)
  summary.flagged = count ?? 0
  if (summary.flagged > 0) {
    console.error(`ALERT: ${summary.flagged} paid gift-card orders unfulfilled > 1h`)
  }

  // (h) finished, and still waiting for its Mindbody sale: the run that was
  // posting the sale stopped before it could write the outcome (it was killed,
  // or that write failed). Mindbody may or may not have the sale, and there is
  // no proven way yet to ask it by card number for a sale posted through the
  // API, so posting again here could sell the card twice. It is reported on
  // every run until staff look the card up in Mindbody and settle the order
  // (sold there: mindbody_status = 'registered'; not sold: 'failed', which
  // pass (c) then retries).
  const { data: unknownSales } = await supabase
    .from('gc_orders')
    .select('order_number')
    .eq('status', 'fulfilled')
    .eq('mindbody_status', 'pending')
    .limit(25)
  summary.saleOutcomeUnknown = unknownSales?.length ?? 0
  if (summary.saleOutcomeUnknown > 0) {
    console.error(
      `ALERT: ${summary.saleOutcomeUnknown} gift-card order(s) are finished but the outcome of their Mindbody sale ` +
        `is unknown; check the card in Mindbody before selling it again: ` +
        (unknownSales ?? []).map((o) => o.order_number).join(', ')
    )
  }

  return NextResponse.json({ ok: true, ...summary })
}
