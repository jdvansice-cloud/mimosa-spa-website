import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { fulfillOrder, deliverOrder } from '@/lib/giftshop/fulfillment'
import { onlineSalesGate, otherBranchSale } from '@/lib/giftcards/onlineSalesGate'
import { refundedCardOrders, type PickupOrderRow } from '@/lib/giftshop/pickupRows'

/** The columns this route reads; a desk resending gets the whole row (refund check). */
type OrderRow = PickupOrderRow & {
  recipient_email: string | null
  mindbody_location_id: number | null
  scheduled_send_at: string | null
  email_sent_at: string | null
}

// POST /api/admin/giftcards/orders/[id] { action }
//   resend        → re-run delivery (emails/WhatsApp); with `channel: 'email'`
//                   the emails alone (the card page's "Reenviar correo")
//   retry_mindbody→ post a failed Mindbody sale again (re-runs fulfillment)
//   mark_paid     → operator verified the payment in the Tilopay portal
//                   (lost-redirect case); requires typing the tpt id
// The desk of the branch these sales are recorded at may do the first two;
// mark_paid stays with administration (lib/giftcards/onlineSalesAccess.ts).
// The desk of the other branch only looks at the online sales: it is refused
// all three.
// `resend` is also open to any gift card staff, from the card page: it sends
// the card's email again. The page asks for the email alone, so a recipient
// who has the WhatsApp is not messaged again; the WhatsApp goes again only
// from the orders list, which asks first. A desk that does not work on the
// online sales gets the email alone and nothing else here. Such a desk, or the
// shop branch's desk on a card recorded at another branch, does not send a
// gift that is still waiting for its day. No desk resends a refunded purchase.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const action = body.action as string
  const supabase = giftshopAdminClient()
  // Every desk may send an online card's email again; the other actions keep
  // the gate. The access is read once, so a failed read is a refusal that says so.
  const gate = await onlineSalesGate(supabase, ctx, { screen: 'card', action })
  // The one thing a desk that does not work on the online sales may do here:
  // send a card's email again, as the card page asks (the email alone, never
  // the "Reenviar" of the list, which also sends the WhatsApp). Only the gate's
  // own two reasons are let through, and only for this; the desk is never
  // treated as a branch or full admin.
  const deskWithoutAccess =
    action === 'resend' && body.channel === 'email' &&
    gate.refused !== null && (gate.reason === 'no_online_access' || gate.reason === 'view_only')
  if (gate.refused && !deskWithoutAccess) return gate.refused

  // A desk resending reads the whole row: the refund columns of a shop order
  // exist only on some databases, and `*` names none of them.
  const deskResend = action === 'resend' && ctx.locationConfigId != null
  const columns = deskResend ? '*' : 'id, status, recipient_email, mindbody_location_id, scheduled_send_at, email_sent_at'
  const { data: order } = await supabase
    .from('gc_orders')
    .select(columns)
    .eq('id', id).single<OrderRow>()
  if (!order) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // A card with no branch of its own is recorded at the shop's, which is the desk's.
  const otherBranch =
    !gate.refused && gate.access === 'branch' &&
    order.mindbody_location_id != null && order.mindbody_location_id !== gate.locationId
  // The shop branch's desk resends a card recorded at another branch from the
  // card page, as the desk with no access does: the same limits apply.
  const limitedResend = deskWithoutAccess || (action === 'resend' && otherBranch)
  if (otherBranch && !limitedResend) return otherBranchSale()
  // A desk does not hand out the card link of a refunded purchase again.
  if (deskResend) {
    const refunded = await refundedCardOrders(supabase, [order])
    if (!refunded) return NextResponse.json({ error: 'No se pudo comprobar si hubo reembolso.' }, { status: 500 })
    if (refunded.has(order.id)) {
      return NextResponse.json({ error: 'Con reembolso: consultar a la gerencia' }, { status: 403 })
    }
  }
  if (
    limitedResend && !order.email_sent_at && order.scheduled_send_at &&
    new Date(order.scheduled_send_at).getTime() > Date.now()
  ) {
    const day = new Date(order.scheduled_send_at).toLocaleDateString('es', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Panama',
    })
    return NextResponse.json(
      { error: `Este regalo está programado para el ${day}. Todavía no se ha enviado.` },
      { status: 409 }
    )
  }

  try {
    if (action === 'resend' && body.channel === 'email') {
      // The emails alone: what the order holds about its WhatsApp stays.
      await supabase.from('gc_orders').update({ email_sent_at: null }).eq('id', id)
      await deliverOrder(id, { forceReceipt: !order.recipient_email, emailOnly: true })
      return NextResponse.json({ ok: true })
    }

    if (action === 'resend') {
      // The reason of a failed WhatsApp goes too: the engine tries a WhatsApp
      // once by itself and then leaves the order, and this is how staff have
      // it tried again.
      await supabase
        .from('gc_orders')
        .update({ email_sent_at: null, whatsapp_sent_at: null, whatsapp_error: null })
        .eq('id', id)
      // "Delivered" belongs to the message that went before. On its own: the
      // column comes with migration 20261207_gc_whatsapp_delivery, and where
      // that has not run this write is refused while the one above still holds.
      const { error: deliveredError } = await supabase
        .from('gc_orders')
        .update({ whatsapp_delivered_at: null })
        .eq('id', id)
      if (deliveredError) {
        console.error('whatsapp_delivered_at not cleared (migration 20261207_gc_whatsapp_delivery applied?):', deliveredError.message)
      }
      // Self-delivery orders have no recipient email: what gets re-sent is the
      // buyer's copy of this card's receipt, with its view and send links.
      await deliverOrder(id, { forceReceipt: !order.recipient_email })
      return NextResponse.json({ ok: true })
    }

    if (action === 'retry_mindbody') {
      // The order is not marked as waiting first: the engine takes a failed
      // sale itself, right before it posts and only while it is still failed.
      // So an order the cron has sold since the list was loaded is not sold a
      // second time, and a run that cannot read the order leaves it failed
      // (the list keeps offering "retry", and the cron keeps trying it).
      await fulfillOrder(id, undefined, { retryFailedSale: true })
      return NextResponse.json({ ok: true })
    }

    if (action === 'mark_paid') {
      if (order.status !== 'pending' && order.status !== 'payment_failed') {
        return NextResponse.json({ error: `Order is ${order.status}` }, { status: 400 })
      }
      const tpt = String(body.tpt || '').trim()
      if (!tpt) {
        return NextResponse.json(
          { error: 'Se requiere el id de transacción de Tilopay (tpt)' },
          { status: 400 }
        )
      }
      await supabase
        .from('gc_orders')
        .update({
          status: 'paid',
          paid_at: new Date().toISOString(),
          tilopay_tpt: tpt,
          tilopay_description: 'Verificado manualmente en el portal Tilopay',
        })
        .eq('id', id)
      await fulfillOrder(id)
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Action failed' },
      { status: 500 }
    )
  }
}
