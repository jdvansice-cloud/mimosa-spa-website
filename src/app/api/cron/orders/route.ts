import { NextRequest, NextResponse } from 'next/server'
import { loadOrder, ordersAdminClient, runPaidOrderPipeline } from '@/lib/orders/pipeline'
import { sendOrderReceipt } from '@/lib/orders/orderReceipt'
import {
  RECOVERY_GRACE_MS,
  pendingOrderIds,
  recoverOrderPayment,
  recoverPendingPayments,
  withPendingCardPayment,
} from '@/lib/orders/paymentRecovery'
import { recoveryServices } from '@/lib/orders/paymentRecoveryServices'
import { QUIET_BEFORE_RESUME_MS, purchasesOwedAReceipt, stuckOrders } from '@/lib/orders/stuckOrders'
import { SITE_URL } from '@/lib/nav'

export const maxDuration = 300

/**
 * How many day-old unpaid orders one run closes, oldest first. They are named
 * by id in the request that asks which of them reached Tilopay and in the one
 * that closes them, and a request only takes so many: a pile too large for
 * one would fail that read on every run, and nothing would ever be closed.
 * Whatever is left is closed by the next runs.
 */
const EXPIRE_PER_RUN = 100

/**
 * GET /api/cron/orders — every 10 min. Finishes what the callback started
 * whenever a step died mid-flight, and expires abandoned drafts.
 *
 *  - paid orders that are not finished (authorized, booked, captured, posted, invoiced; the exact
 *    rule is in lib/orders/stuckOrders.ts), untouched for 3 min → re-run the pipeline
 *    (every step is status-guarded + the poster verifies /sale/sales before
 *    retrying, so re-runs are safe). ≤5 posting attempts, then admin-only.
 *  - totals_verified with a card payment still open, 4 min to 2 h old → ask
 *    Tilopay whether it was paid after all (the buyer never came back, or the
 *    redirect was rejected). A paid gift-card order is finished here; any other
 *    approved payment is emailed to staff once. Asked one last time before expiry.
 *  - gift cards of a bag purchase finished for 3 min with no receipt sent (the mail
 *    service was down) → send the purchase receipt and the staff notice; tried for a day.
 *  - draft/totals_verified older than 24h → expired.
 *  - Surfaces alarm counts in the response for log-based alerting.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const supabase = ordersAdminClient()
  const origin = SITE_URL || request.nextUrl.origin
  const threeMinAgo = new Date(Date.now() - QUIET_BEFORE_RESUME_MS).toISOString()
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const results = {
    resumed: 0, ok: 0, failed: 0, expired: 0, needsAdmin: 0, expiredWithPayment: 0, receiptsSent: 0,
    paymentsChecked: 0, paymentsRecovered: 0, paymentsNeedReview: 0, paymentChecksFailed: 0,
  }

  // Resume stuck in-flight orders (which ones: lib/orders/stuckOrders.ts).
  for (const o of await stuckOrders(supabase, threeMinAgo)) {
    if (o.failure_code === 'capture_failed') { results.needsAdmin++; continue }
    if (o.posting_attempts >= 5) { results.needsAdmin++; continue }
    results.resumed++
    try {
      const outcome = await runPaidOrderPipeline(o.id, origin)
      if (outcome.ok) results.ok++
      else results.failed++
    } catch (e) {
      results.failed++
      console.error('cron orders: pipeline error for', o.id, e)
    }
  }

  // Charged but unfinished: the order still waits for its card payment, yet
  // Tilopay may have taken it (the buyer closed the page before the redirect,
  // or the redirect was rejected). Tilopay is asked directly; the redirect is
  // not trusted for any of this. See lib/payments/reconcile.ts.
  const recovery = recoveryServices(origin)
  const recoverOne = (id: string) =>
    recoverOrderPayment(supabase, id, recovery, { graceMs: RECOVERY_GRACE_MS })
  const addTally = (t: Awaited<ReturnType<typeof recoverPendingPayments>>) => {
    results.paymentsChecked += t.checked
    results.paymentsRecovered += t.recovered
    results.paymentsNeedReview += t.needReview
    results.paymentChecksFailed += t.failed
  }
  try {
    addTally(await recoverPendingPayments(await pendingOrderIds(supabase, new Date()), recoverOne))
  } catch (e) {
    console.error('cron orders: payment recovery pass failed', e)
  }

  // Purchase receipts that did not go out (mail API down at the time): the
  // cards are issued, so retry for a day. Only for cards that have been
  // finished for three minutes: before that the purchase may still be in the
  // hands of the run that sends the receipt itself.
  for (const number of await purchasesOwedAReceipt(supabase, threeMinAgo, dayAgo)) {
    try {
      const { data: row } = await supabase.from('orders').select('id').eq('order_number', number).single()
      const paid = row ? await loadOrder(supabase, row.id) : null
      if (paid && (await sendOrderReceipt(supabase, paid)).sent) results.receiptsSent++
    } catch (e) {
      console.error('cron orders: receipt retry failed for', number, e)
    }
  }

  // Expire abandoned checkouts (never paid).
  const { data: toExpire, error: toExpireError } = await supabase
    .from('orders')
    .select('id, order_number')
    .in('status', ['draft', 'totals_verified'])
    .lt('created_at', dayAgo)
    .order('created_at')
    .limit(EXPIRE_PER_RUN)
  // A list that was not answered is not "no order to look at": the update
  // below would then close every day-old order with no last look at Tilopay.
  // Nothing is expired on this run, and the next one reads the list again.
  let lastLookMade = !toExpireError
  if (toExpireError) {
    console.error(
      'cron orders: nothing was expired on this run, the orders to expire could not be read:',
      toExpireError.message
    )
  }
  // An order whose own last look stopped before it learned anything (the
  // order could not be read) is not closed on this run either: it stays as it
  // is, and the next run looks again.
  const notLookedAt = new Set<string>()
  if (toExpire && toExpire.length > 0) {
    // Last look before an unpaid order is closed for good. Only orders that
    // reached Tilopay (a processPayment failure marks its row 'failed'). One
    // that turns out paid is finished here and no longer matches the update
    // below; the alarm is left for what Tilopay approved and nobody finished,
    // and for what could not be asked.
    try {
      const open = await withPendingCardPayment(supabase, toExpire.map(o => o.id as string))
      const lastLook = await recoverPendingPayments(open, recoverOne)
      addTally(lastLook)
      for (const o of toExpire) {
        const id = o.id as string
        if (!open.includes(id)) continue
        if (lastLook.threw.includes(id)) {
          notLookedAt.add(id)
          console.error(
            'cron orders: not expired on this run, its last payment check could not be made (the next run looks again):',
            o.order_number
          )
          continue
        }
        const result = lastLook.outcomes[id]?.result
        if (result === 'review' || result === 'unknown' || result === undefined) {
          console.error(
            result === 'review'
              ? 'ALARM: expiring an order Tilopay approved and nobody finished — see the notice sent to staff'
              : 'ALARM: expiring an order without an answer from Tilopay — check it in the Tilopay portal',
            o.order_number
          )
          results.expiredWithPayment++
        }
      }
    } catch (e) {
      // Which of the orders reached Tilopay could not be read: none of them
      // has had its last look, so none is closed. The next run asks again.
      lastLookMade = false
      console.error('cron orders: nothing was expired on this run, the last payment check before expiry failed', e)
    }
  }
  // By id: the orders listed above and no other, each after its last look.
  // Still guarded by status, so one that was just finished is not closed.
  const expiring = lastLookMade
    ? (toExpire ?? []).map(o => o.id as string).filter(id => !notLookedAt.has(id))
    : []
  if (expiring.length > 0) {
    const { data: expired } = await supabase
      .from('orders')
      .update({ status: 'expired', updated_at: new Date().toISOString() })
      .in('id', expiring)
      .in('status', ['draft', 'totals_verified'])
      .select('id')
    results.expired = expired?.length ?? 0
  }

  // Alarm: anything sitting authorized >1h means capture never ran.
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count: staleAuth } = await supabase
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'authorized')
    .lt('authorized_at', hourAgo)
  if ((staleAuth ?? 0) > 0) {
    console.error(`ALARM: ${staleAuth} order(s) authorized >1h without capture — check ${SITE_URL}/admin/pedidos`)
  }

  // Sanity check endpoint usage: also verify a specific order when asked
  // (?orderId= for manual ops, e.g. after fixing a price mismatch).
  const orderId = request.nextUrl.searchParams.get('orderId')
  if (orderId) {
    const loaded = await loadOrder(supabase, orderId)
    if (loaded) {
      const outcome = await runPaidOrderPipeline(orderId, origin)
      return NextResponse.json({ ...results, manual: { orderId, outcome } })
    }
  }

  return NextResponse.json(results)
}
