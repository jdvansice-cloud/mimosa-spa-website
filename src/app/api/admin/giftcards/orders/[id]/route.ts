import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { fulfillOrder, deliverOrder } from '@/lib/giftshop/fulfillment'
import { onlineSalesGate, otherBranchSale } from '@/lib/giftcards/onlineSalesGate'

// POST /api/admin/giftcards/orders/[id] { action }
//   resend        → re-run delivery (emails/WhatsApp)
//   retry_mindbody→ post a failed Mindbody sale again (re-runs fulfillment)
//   mark_paid     → operator verified the payment in the Tilopay portal
//                   (lost-redirect case); requires typing the tpt id
// The desk of the branch these sales are recorded at may do the first two;
// mark_paid stays with administration (lib/giftcards/onlineSalesAccess.ts).
// `resend` is also open to any gift card staff, from the card page: it touches
// the email only. A desk with no access to the online sales does not send a
// gift that is still waiting for its day.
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
  // The one thing a desk with no access to the online sales may do here: send an
  // email again. Only the gate's own "no online access" reason is let through,
  // and only for this action; the desk is never treated as a branch or full admin.
  const deskWithoutAccess = action === 'resend' && gate.refused !== null && gate.reason === 'no_online_access'
  if (gate.refused && !deskWithoutAccess) return gate.refused

  const { data: order } = await supabase
    .from('gc_orders')
    .select('id, status, recipient_email, mindbody_location_id, scheduled_send_at, email_sent_at')
    .eq('id', id).single()
  if (!order) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (
    deskWithoutAccess && !order.email_sent_at && order.scheduled_send_at &&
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
  // A card with no branch of its own is recorded at the shop's, which is the desk's.
  if (!gate.refused && gate.access === 'branch' && order.mindbody_location_id != null && order.mindbody_location_id !== gate.locationId) {
    return otherBranchSale()
  }

  try {
    if (action === 'resend') {
      await supabase
        .from('gc_orders')
        .update({ email_sent_at: null, whatsapp_sent_at: null })
        .eq('id', id)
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
