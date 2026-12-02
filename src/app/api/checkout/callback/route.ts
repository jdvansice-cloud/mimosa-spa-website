import { NextRequest, NextResponse } from 'next/server'
import { verifyTilopayHash } from '@/lib/payments/tilopay'
import { SITE_URL } from '@/lib/nav'
import { signOrderNumber as sig } from '@/lib/giftshop/sign'
import { isImmediateCapture } from '@/lib/orders/giftCardItems'
import { loadOrder, ordersAdminClient, runPaidOrderPipeline } from '@/lib/orders/pipeline'
import { claimCallbackCheck, recoverOrderPayment } from '@/lib/orders/paymentRecovery'
import { recoveryServices } from '@/lib/orders/paymentRecoveryServices'

/**
 * GET /api/checkout/callback — Tilopay redirect for unified orders.
 * The Tilopay charge is an AUTHORIZATION ONLY (capture:0) when the bag holds a
 * service, and an immediate capture (capture:1) for gift-card-only bags: this
 * route claims the order, books the appointment, captures on success or voids on slot
 * loss, then posts to Mindbody. Hash-verified and idempotent — refreshes and
 * duplicate hits are safe (status-guarded claim, pipeline steps re-entrant).
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams
  const supabase = ordersAdminClient()

  let orderId: string | null = null
  const returnData = q.get('returnData')
  if (returnData) {
    try {
      orderId = Buffer.from(returnData, 'base64url').toString('utf8')
    } catch {
      orderId = null
    }
  }
  let loaded = orderId ? await loadOrder(supabase, orderId) : null
  if (!loaded && q.get('order')) {
    const { data } = await supabase
      .from('orders').select('id').eq('order_number', q.get('order')).single()
    loaded = data ? await loadOrder(supabase, data.id) : null
  }
  if (!loaded) {
    return NextResponse.redirect(`${SITE_URL}/es/checkout/error?reason=notfound`, 303)
  }

  const { order } = loaded
  const locale = order.locale === 'en' ? 'en' : 'es'
  const errorUrl = (reason: string) =>
    `${SITE_URL}/${locale}/checkout/error?o=${order.order_number}&reason=${reason}`
  const graciasUrl =
    `${SITE_URL}/${locale}/checkout/gracias?o=${order.order_number}&k=${sig(order.order_number)}`

  // Verify Tilopay's hash BEFORE anything else, including the "already resolved"
  // shortcut below: its signed thank-you link shows the buyer's email and the
  // gift card links, so an order number alone must never earn it.
  const tp = loaded.payments.find(p => p.kind === 'tilopay')
  if (!tp) {
    return NextResponse.redirect(errorUrl('invalid'), 303)
  }

  const valid = verifyTilopayHash({
    code: q.get('code'),
    description: q.get('description'),
    auth: q.get('auth'),
    order: q.get('order'),
    tpt: q.get('tpt'),
    crd: q.get('crd'),
    OrderHash: q.get('OrderHash'),
    orderNumber: order.order_number,
    amountCents: tp.amount_cents,
    buyerEmail: order.buyer_email ?? '',
  })
  if (!valid) {
    console.error('Checkout callback hash mismatch for', order.order_number)
    // This URL is public, so a redirect we cannot verify proves nothing and
    // changes nothing by itself. But a buyer whose genuine redirect is rejected
    // has been charged: when the redirect claims an approval for an order that
    // is still waiting for its card payment, ask Tilopay directly and act on
    // ITS answer (finish the order, or alert staff — see payments/reconcile.ts).
    // Rate-limited per order; the orders cron asks again either way.
    if (q.get('code') === '1' && order.status === 'totals_verified' && tp.status === 'pending') {
      const services = recoveryServices(request.nextUrl.origin)
      try {
        if (await claimCallbackCheck(supabase, 'orders', order.id, 'totals_verified', services.now())) {
          const outcome = await recoverOrderPayment(supabase, order.id, services, {
            hint: {
              tpt: q.get('tpt'),
              selectedMethod: q.get('selected_method'),
              crd: q.get('crd'),
              brand: q.get('brand') ?? q.get('card_type'),
              lastDigits: q.get('last-digits'),
            },
          })
          console.error('Checkout callback: Tilopay consulted for', order.order_number, '→', outcome.result)
        }
      } catch (e) {
        console.error('Checkout callback: payment check failed (the cron retries):', order.order_number, e)
      }
      // One page whatever Tilopay said: it shows nothing about the order, and
      // never the signed thank-you link, which only a verified redirect earns.
      return NextResponse.redirect(errorUrl('verifying'), 303)
    }
    return NextResponse.redirect(errorUrl('invalid'), 303)
  }

  // Already resolved (refresh / duplicate) → show the outcome.
  if (['captured', 'posted', 'invoiced', 'fulfilled', 'booked'].includes(order.status)) {
    return NextResponse.redirect(graciasUrl, 303)
  }
  if (order.status === 'cancelled') {
    return NextResponse.redirect(errorUrl(order.failure_code === 'slot_lost_voided' ? 'slot' : 'declined'), 303)
  }

  const approved = q.get('code') === '1'

  if (!approved) {
    await supabase.from('order_payments')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', tp.id).eq('status', 'pending')
    await supabase.from('orders')
      .update({
        failure_code: 'auth_declined',
        failure_detail: (q.get('description') ?? 'declined').slice(0, 300),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id).eq('status', 'totals_verified')
    return NextResponse.redirect(errorUrl('declined'), 303)
  }

  // Gift-card-only orders were charged with capture:1 (already captured);
  // anything with a service is an authorization held until the slot is booked.
  const immediate = isImmediateCapture(loaded.items)
  const now = new Date().toISOString()

  // Idempotent claim: only one request flips totals_verified → authorized/captured.
  const { data: claimed } = await supabase
    .from('orders')
    .update(immediate
      ? { status: 'captured', authorized_at: now, captured_at: now, updated_at: now }
      : { status: 'authorized', authorized_at: now, updated_at: now })
    .eq('id', order.id)
    .eq('status', 'totals_verified')
    .select('id')

  if (claimed && claimed.length > 0) {
    await supabase.from('order_payments')
      .update({
        status: immediate ? 'captured' : 'authorized',
        tilopay_tpt: q.get('tpt'),
        tilopay_auth: q.get('auth'),
        tilopay_method: [
          q.get('selected_method') ?? '',
          q.get('crd') ?? '',
          q.get('brand') ?? q.get('card_type') ?? '',
          q.get('last-digits') ?? '',
        ].join('|').slice(0, 160) || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', tp.id)
    await supabase.from('order_payments')
      .update({ status: 'authorized', updated_at: new Date().toISOString() })
      .eq('order_id', order.id).eq('kind', 'gift_card').eq('status', 'pending')

    const outcome = await runPaidOrderPipeline(order.id, request.nextUrl.origin)
    if (!outcome.ok) {
      if (outcome.reason === 'slot_lost') return NextResponse.redirect(errorUrl('slot'), 303)
      if (outcome.reason === 'capture_failed') return NextResponse.redirect(errorUrl('pending'), 303)
      // posting_failed: customer is booked + charged — their side is fine;
      // the cron + admin queue finish the Mindbody posting.
    }
  }

  return NextResponse.redirect(graciasUrl, 303)
}
