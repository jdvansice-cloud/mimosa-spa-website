import { NextRequest, NextResponse } from 'next/server'
import { loadOrder, ordersAdminClient, runPaidOrderPipeline } from '@/lib/orders/pipeline'
import { sendOrderReceipt } from '@/lib/orders/orderReceipt'
import { parentOrderNumber } from '@/lib/orders/giftCardItems'
import { SITE_URL } from '@/lib/nav'

export const maxDuration = 300

/**
 * GET /api/cron/orders — every 10 min. Finishes what the callback started
 * whenever a step died mid-flight, and expires abandoned drafts.
 *
 *  - authorized/booked/captured (and posted-but-unfulfilled posting_failed) orders older than 3 min → re-run the pipeline
 *    (every step is status-guarded + the poster verifies /sale/sales before
 *    retrying, so re-runs are safe). ≤5 posting attempts, then admin-only.
 *  - draft/totals_verified older than 24h → expired.
 *  - Surfaces alarm counts in the response for log-based alerting.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const supabase = ordersAdminClient()
  const origin = SITE_URL || request.nextUrl.origin
  const threeMinAgo = new Date(Date.now() - 3 * 60 * 1000).toISOString()
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const results = { resumed: 0, ok: 0, failed: 0, expired: 0, needsAdmin: 0, expiredWithPayment: 0, receiptsSent: 0 }

  // Resume stuck in-flight orders.
  const { data: stuck } = await supabase
    .from('orders')
    .select('id, status, posting_attempts, failure_code')
    // Plus mixed orders already posted to Mindbody whose gift-card hand-off
    // then failed (posted, un-fulfilled, posting_failed). Gift-card-only
    // orders stay 'captured' on hand-off failure and use the first clause.
    .or('status.in.(authorized,booked,captured),and(status.eq.posted,fulfilled_at.is.null,failure_code.eq.posting_failed)')
    .lt('updated_at', threeMinAgo)
    .order('created_at')
    .limit(20)

  for (const o of stuck ?? []) {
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

  // Purchase receipts that did not go out (mail API down at the time): the
  // cards are issued, so retry for a day. The query errors harmlessly until
  // migration 20261201 (receipt_sent_at) is applied.
  const { data: unsent } = await supabase
    .from('gc_orders')
    .select('order_number')
    .eq('status', 'fulfilled')
    .is('receipt_sent_at', null)
    .like('order_number', 'MO-%-G%')
    .gte('created_at', dayAgo)
    .limit(40)
  const parents = [...new Set((unsent ?? []).map(r => parentOrderNumber(r.order_number as string)).filter((x): x is string => !!x))]
  for (const number of parents) {
    try {
      const { data: row } = await supabase.from('orders').select('id').eq('order_number', number).single()
      const paid = row ? await loadOrder(supabase, row.id) : null
      if (paid && (await sendOrderReceipt(supabase, paid)).sent) results.receiptsSent++
    } catch (e) {
      console.error('cron orders: receipt retry failed for', number, e)
    }
  }

  // Expire abandoned checkouts (never paid).
  const { data: toExpire } = await supabase
    .from('orders')
    .select('id, order_number')
    .in('status', ['draft', 'totals_verified'])
    .lt('created_at', dayAgo)
  if (toExpire && toExpire.length > 0) {
    // Only rows that reached Tilopay: a processPayment failure marks its row 'failed'.
    const { data: paidRows } = await supabase
      .from('order_payments')
      .select('order_id')
      .eq('kind', 'tilopay')
      .neq('status', 'failed')
      .in('order_id', toExpire.map(o => o.id))
    const withPayment = new Set((paidRows ?? []).map(r => r.order_id as string))
    for (const o of toExpire) {
      if (withPayment.has(o.id as string)) {
        console.error('ALARM: expiring order with a Tilopay payment row — reconcile in the Tilopay portal', o.order_number)
        results.expiredWithPayment++
      }
    }
  }
  const { data: expired } = await supabase
    .from('orders')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .in('status', ['draft', 'totals_verified'])
    .lt('created_at', dayAgo)
    .select('id')
  results.expired = expired?.length ?? 0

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
