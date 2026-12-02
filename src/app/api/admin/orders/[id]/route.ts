import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { loadOrder, ordersAdminClient, runPaidOrderPipeline } from '@/lib/orders/pipeline'
import { captureUnconfirmed, holdNotReleased } from '@/lib/orders/paidStatus'
import {
  captureTilopayPayment,
  refundTilopayPayment,
  voidTilopayPayment,
  type TilopayModificationResult,
} from '@/lib/payments/tilopay'
import { SITE_URL } from '@/lib/nav'

/**
 * The answer for a capture, void or refund that was not done. "Tilopay
 * rechazó" only when Tilopay said no: when it could not be reached nothing
 * changed, and when it was asked and did not answer the money may have moved,
 * which the admin has to know before pressing the button again.
 */
function notDone(res: TilopayModificationResult, rejected: string) {
  const error =
    res.unanswered === 'not_sent'
      ? 'No se pudo conectar con Tilopay. No se hizo ningún cambio: intenta de nuevo en unos minutos.'
      : res.unanswered === 'no_answer'
        ? 'Tilopay no respondió. Puede que la operación sí se haya hecho: revisa la transacción en Tilopay antes de intentar de nuevo.'
        : rejected
  return NextResponse.json({ error, raw: res.raw }, { status: 502 })
}

/**
 * POST /api/admin/orders/[id] — manual recovery actions.
 *  retry     re-run the pipeline (book/capture/post) — the everyday fix.
 *            Refused for an order that was never paid (declined, abandoned,
 *            cancelled, refunded): the pipeline would complete it for free.
 *  capture   retry only the Tilopay capture after a capture_failed (skipped
 *            when the order already says it was charged), then the pipeline
 *  void      release an authorization (customer never charged)
 *  refund    refund a captured payment (Tilopay leg only — Mindbody cannot
 *            return a Custom-tender sale, so the POS refund is flagged instead)
 *  pos_refund_done  staff confirming that POS refund was recorded
 *  hold_released    staff confirming the hold of a lost slot is gone at Tilopay,
 *                   when `void` could not release it from here
 *  charge_confirmed staff confirming the charge is in Tilopay after a capture
 *                   that did not come back approved, when `capture` only gets
 *                   refused again; then the pipeline
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const action = String(body.action ?? '')
  const supabase = ordersAdminClient()
  const loaded = await loadOrder(supabase, id)
  if (!loaded) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

  const tp = loaded.payments.find(p => p.kind === 'tilopay')
  const now = new Date().toISOString()

  if (action === 'retry') {
    const outcome = await runPaidOrderPipeline(id, SITE_URL || request.nextUrl.origin)
    if (!outcome.ok && outcome.reason === 'not_paid') {
      return NextResponse.json(
        { error: 'Este pedido no tiene un pago confirmado, así que no hay nada que reintentar. Si el cliente pagó, revisa la transacción en Tilopay.' },
        { status: 409 }
      )
    }
    const refreshed = await loadOrder(supabase, id)
    return NextResponse.json({ ok: outcome.ok, outcome, order: refreshed?.order })
  }

  if (action === 'capture') {
    if (!tp) return NextResponse.json({ error: 'No hay pago con tarjeta en esta orden' }, { status: 400 })
    // An order that already says it was charged (captured_at) is not captured
    // again: Tilopay refuses a second capture, and that refusal is what left
    // it here. The pipeline puts its card row right and finishes it.
    if (!loaded.order.captured_at) {
      const res = await captureTilopayPayment(loaded.order.order_number, tp.amount_cents)
      if (!res.ok) return notDone(res, 'Tilopay rechazó la captura')
      await supabase.from('order_payments').update({ status: 'captured', updated_at: now }).eq('id', tp.id)
      await supabase.from('orders')
        .update({ status: 'captured', captured_at: now, failure_code: null, failure_detail: null, updated_at: now })
        .eq('id', id)
    }
    const outcome = await runPaidOrderPipeline(id, SITE_URL || request.nextUrl.origin)
    return NextResponse.json({ ok: outcome.ok, outcome })
  }

  if (action === 'void') {
    if (!tp) return NextResponse.json({ error: 'No hay pago con tarjeta en esta orden' }, { status: 400 })
    const res = await voidTilopayPayment(loaded.order.order_number, tp.amount_cents)
    if (!res.ok) return notDone(res, 'Tilopay rechazó la anulación')
    await supabase.from('order_payments').update({ status: 'voided', updated_at: now }).eq('id', tp.id)
    await supabase.from('orders')
      .update({ status: 'cancelled', cancelled_at: now, updated_at: now })
      .eq('id', id)
    return NextResponse.json({ ok: true })
  }

  if (action === 'refund') {
    if (!tp) return NextResponse.json({ error: 'No hay pago con tarjeta en esta orden' }, { status: 400 })
    const amountCents = Math.min(Number(body.amountCents) || tp.amount_cents, tp.amount_cents)
    const res = await refundTilopayPayment(loaded.order.order_number, amountCents, 2)
    if (!res.ok) return notDone(res, 'Tilopay rechazó el reembolso')
    await supabase.from('order_payments').update({ status: 'refunded', updated_at: now }).eq('id', tp.id)
    await supabase.from('orders')
      .update({
        status: 'refunded',
        updated_at: now,
        // The matching refund has to be recorded at the POS by hand (the API
        // can't return a Custom-tender sale). Never a void: the sale must
        // survive so the document count matches the nota de crédito.
        pos_refund_required: !!loaded.order.mindbody_sale_id,
        notes: [loaded.order.notes, `Reembolso $${(amountCents / 100).toFixed(2)} por ${ctx.email ?? 'admin'}`]
          .filter(Boolean).join(' | '),
      })
      .eq('id', id)

    // Nota de crédito referencing the original CUFE — emitted automatically.
    const { emitCreditNoteForOrder } = await import('@/lib/efactura/emit')
    const nc = await emitCreditNoteForOrder(id, supabase)

    // The Mindbody leg stays manual: a Custom-tender sale can't be returned
    // via API, so staff record the refund at the POS.
    return NextResponse.json({
      ok: true,
      creditNote: nc,
      manualSteps: [
        `Registrar el reembolso de la venta #${loaded.order.mindbody_sale_id ?? ''} en Mindbody (POS) — no anular.`,
        ...(nc.ok && !('skipped' in nc && nc.skipped)
          ? []
          : ['Revisar la nota de crédito en /admin/facturas.']),
      ],
    })
  }

  if (action === 'pos_refund_done') {
    // Staff confirming the refund was recorded at the Mindbody POS. Stored with
    // who and when so the outstanding-work list clears on evidence, not memory.
    await supabase.from('orders')
      .update({ pos_refund_done_at: now, pos_refund_done_by: ctx.email ?? 'admin', updated_at: now })
      .eq('id', id)
    return NextResponse.json({ ok: true })
  }

  if (action === 'hold_released') {
    // A slot was lost and Tilopay would not release the hold from here (it had
    // already lapsed, or was released in the Tilopay portal). Staff confirm it
    // is gone, and the card row says so from now on. Refused for any other
    // order: `voided` tells the pipeline the money is gone, and on a live
    // authorization that would strand a paid order.
    if (!tp || !holdNotReleased({ ...loaded.order, payments: loaded.payments })) {
      return NextResponse.json({ error: 'Este pedido no tiene una retención pendiente de liberar.' }, { status: 409 })
    }
    await supabase.from('order_payments').update({ status: 'voided', updated_at: now }).eq('id', tp.id)
    await supabase.from('orders')
      .update({
        notes: [loaded.order.notes, `Retención dada por liberada por ${ctx.email ?? 'admin'}`].filter(Boolean).join(' | '),
        updated_at: now,
      })
      .eq('id', id)
    return NextResponse.json({ ok: true })
  }

  if (action === 'charge_confirmed') {
    // A capture did not come back approved, and the charge is in Tilopay all
    // the same (its answer was lost, or it was a second capture of a hold
    // already captured). `capture` only gets refused again, so staff confirm
    // what the Tilopay portal shows and the order goes on from there. Nothing
    // is asked of Tilopay. Refused for any other order: this marks it charged
    // with no further check, and the pipeline then completes it.
    if (!tp || !captureUnconfirmed({ ...loaded.order, payments: loaded.payments })) {
      return NextResponse.json({ error: 'Este pedido no tiene un cobro pendiente de confirmar.' }, { status: 409 })
    }
    await supabase.from('order_payments').update({ status: 'captured', updated_at: now }).eq('id', tp.id)
    await supabase.from('orders')
      .update({
        status: 'captured',
        captured_at: now,
        failure_code: null,
        failure_detail: null,
        notes: [loaded.order.notes, `Cobro confirmado en Tilopay por ${ctx.email ?? 'admin'}`].filter(Boolean).join(' | '),
        updated_at: now,
      })
      .eq('id', id)
    const outcome = await runPaidOrderPipeline(id, SITE_URL || request.nextUrl.origin)
    return NextResponse.json({ ok: outcome.ok, outcome })
  }

  return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
}
