import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { loadOrder, ordersAdminClient, runPaidOrderPipeline } from '@/lib/orders/pipeline'
import {
  captureUnconfirmed, hasChargeToRefund, hasHoldToRelease, hasPaymentToCapture, holdNotReleased, VALUE_MISMATCH_PREFIX,
} from '@/lib/orders/paidStatus'
import { isImmediateCapture } from '@/lib/orders/giftCardItems'
import {
  captureTilopayPayment,
  refundTilopayPayment,
  voidTilopayPayment,
  type TilopayModificationResult,
} from '@/lib/payments/tilopay'
import { SITE_URL } from '@/lib/nav'
import { onlineSalesGate, otherBranchSale } from '@/lib/giftcards/onlineSalesGate'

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
 *            when the order already says it was charged, and left to the
 *            pipeline when the order is not booked yet), then the pipeline
 *  void      release an authorization (customer never charged)
 *  refund    refund a captured payment (Tilopay leg only — Mindbody cannot
 *            return a Custom-tender sale, so the POS refund is flagged instead)
 *            capture, void and refund answer 409 and ask nothing of Tilopay
 *            when the order, as it is now, has no such money to act on
 *  pos_refund_done  staff confirming that POS refund was recorded
 *  hold_released    staff confirming the hold of a lost slot is gone at Tilopay,
 *                   when `void` could not release it from here
 *  charge_confirmed staff confirming the charge is in Tilopay after a capture
 *                   that did not come back approved, when `capture` only gets
 *                   refused again; then the pipeline
 *  card_value_checked  staff confirming they corrected, in Mindbody, a card
 *                   that was issued there for another value than it shows
 *  close_uncharged  give up an order whose capture failed for good: release
 *                   the hold and cancel the order. The Mindbody appointment is
 *                   not touched; the answer tells staff it is still booked
 *  no_charge_confirmed  the same, on the word of staff that Tilopay shows
 *                   neither a charge nor a hold, when Tilopay refused the release
 *
 * The desk of the branch online sales are recorded at may do `retry` and
 * `card_value_checked`. A refund, `pos_refund_done` included, and whatever else
 * moves money or rests on what the Tilopay portal shows stays with administration
 * (lib/giftcards/onlineSalesAccess.ts). The desk of the other branch only looks
 * at the online sales: every action here is refused it.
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
  const gate = await onlineSalesGate(supabase, ctx, { screen: 'order', action })
  if (gate.refused) return gate.refused

  // Nothing has been done yet when the order cannot be read, and staff are
  // told so in words the page can show (a thrown error reaches it as an empty
  // answer it cannot read).
  let loaded: Awaited<ReturnType<typeof loadOrder>>
  try {
    loaded = await loadOrder(supabase, id)
  } catch (e) {
    console.error(`admin order action "${action}" on ${id} not started:`, e)
    return NextResponse.json(
      { error: 'No se pudo leer el pedido. No se hizo ningún cambio: intenta de nuevo en unos segundos.' },
      { status: 500 }
    )
  }
  if (!loaded) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  if (gate.access === 'branch' && loaded.order.location_id !== gate.locationId) return otherBranchSale()

  const tp = loaded.payments.find(p => p.kind === 'tilopay')
  const now = new Date().toISOString()
  // The order as it is now, for the rules in lib/orders/paidStatus.ts.
  const current = { ...loaded.order, payments: loaded.payments }

  if (action === 'retry') {
    const outcome = await runPaidOrderPipeline(id, SITE_URL || request.nextUrl.origin)
    if (!outcome.ok && outcome.reason === 'not_paid') {
      return NextResponse.json(
        { error: 'Este pedido no tiene un pago confirmado, así que no hay nada que reintentar. Si el cliente pagó, revisa la transacción en Tilopay.' },
        { status: 409 }
      )
    }
    // Read again only to send the order back as it is now. The run is over:
    // a read that is not answered here does not turn its answer into an error.
    const refreshed = await loadOrder(supabase, id).catch(() => null)
    return NextResponse.json({ ok: outcome.ok, outcome, order: refreshed?.order })
  }

  if (action === 'capture') {
    if (!tp) return NextResponse.json({ error: 'No hay pago con tarjeta en esta orden' }, { status: 400 })
    if (!hasPaymentToCapture(current)) {
      return NextResponse.json(
        { error: 'Este pedido no tiene una autorización que cobrar: no se pagó, o la autorización ya fue anulada o reembolsada.' },
        { status: 409 }
      )
    }
    // An order that already says it was charged (captured_at) is not captured
    // again: Tilopay refuses a second capture, and that refusal is what left
    // it here. The pipeline puts its card row right and finishes it.
    //
    // The capture is only made here for a hold whose appointment is booked.
    // An order not booked yet goes straight to the pipeline, which books first
    // and captures after: charged first, a slot that turns out to be taken
    // would leave the customer charged with no appointment and nothing to
    // void. A gift-card-only order was charged when it was paid.
    const holdOfBookedOrder =
      !isImmediateCapture(loaded.items) && !!loaded.order.booked_at && tp.status !== 'captured'
    if (!loaded.order.captured_at && holdOfBookedOrder) {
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
    if (!hasHoldToRelease(current)) {
      return NextResponse.json(
        { error: 'Este pedido no tiene una autorización que anular. Si ya fue cobrado, usa "Reembolsar".' },
        { status: 409 }
      )
    }
    const res = await voidTilopayPayment(loaded.order.order_number, tp.amount_cents)
    if (!res.ok) return notDone(res, 'Tilopay rechazó la anulación')
    await supabase.from('order_payments').update({ status: 'voided', updated_at: now }).eq('id', tp.id)
    // A lost slot was cancelled when the slot was lost: releasing its hold
    // later does not move that date.
    await supabase.from('orders')
      .update(
        loaded.order.status === 'cancelled'
          ? { updated_at: now }
          : { status: 'cancelled', cancelled_at: now, updated_at: now }
      )
      .eq('id', id)
    return NextResponse.json({ ok: true })
  }

  if (action === 'refund') {
    if (!tp) return NextResponse.json({ error: 'No hay pago con tarjeta en esta orden' }, { status: 400 })
    if (!hasChargeToRefund(current)) {
      return NextResponse.json(
        { error: 'Este pedido no tiene un cobro que reembolsar: no se cobró, o ya fue reembolsado.' },
        { status: 409 }
      )
    }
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

  if (action === 'card_value_checked') {
    // A card was issued in Mindbody for another value than it shows, and staff
    // corrected it there. Only this purchase's cards that carry the note are
    // cleared; nothing is asked of Tilopay or Mindbody.
    const withNote = await supabase
      .from('gc_orders')
      .select('id')
      .like('order_number', `${loaded.order.order_number}-G%`)
      .like('mindbody_error', `${VALUE_MISMATCH_PREFIX}%`)
    const cardIds = (withNote.data ?? []).map(c => c.id as string)
    if (cardIds.length === 0) {
      return NextResponse.json({ error: 'Este pedido no tiene una gift card con valor distinto.' }, { status: 409 })
    }
    await supabase.from('gc_orders').update({ mindbody_error: null }).in('id', cardIds)
    await supabase.from('orders')
      .update({
        notes: [loaded.order.notes, `Valor de la gift card dado por corregido por ${ctx.email ?? 'admin'}`].filter(Boolean).join(' | '),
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

  if (action === 'close_uncharged' || action === 'no_charge_confirmed') {
    // A capture that failed for good (the hold lapsed, the card was closed):
    // `capture` only gets refused again and the charge is not in Tilopay, so
    // staff give the order up. Tilopay is asked to release the hold either
    // way. `close_uncharged` closes the order only when Tilopay releases it;
    // `no_charge_confirmed` is staff saying, after that was refused, that the
    // Tilopay portal shows neither a charge nor a hold. Refused for any other
    // order: `voided` tells the pipeline the money is gone, and on a live
    // authorization that would strand a paid order.
    if (!tp || !captureUnconfirmed(current)) {
      return NextResponse.json({ error: 'Este pedido no tiene un cobro fallido que cerrar.' }, { status: 409 })
    }
    const res = await voidTilopayPayment(loaded.order.order_number, tp.amount_cents)
    // No answer says nothing about the hold: nobody's word closes the order yet.
    if (!res.ok && res.unanswered) return notDone(res, 'Tilopay rechazó la anulación')
    const released = res.ok
    if (!released && action !== 'no_charge_confirmed') {
      return NextResponse.json(
        {
          error:
            'Tilopay no liberó la retención: puede que ya haya vencido, o que el pedido sí esté cobrado. ' +
            'Revisa la transacción en Tilopay. Si aparece cobrada, usa "Ya está cobrado". ' +
            'Si ya no aparece cobrada ni retenida, usa "Cerrar de todos modos".',
          needsConfirmation: true,
          raw: res.raw,
        },
        { status: 502 }
      )
    }
    const who = ctx.email ?? 'admin'
    await supabase.from('order_payments').update({ status: 'voided', updated_at: now }).eq('id', tp.id)
    await supabase.from('orders')
      .update({
        // `capture_failed` stays on the order: it says why it went no further.
        status: 'cancelled',
        cancelled_at: now,
        notes: [
          loaded.order.notes,
          released
            ? `Cerrado sin cobro por ${who}`
            : `Cerrado sin cobro por ${who} (Tilopay no liberó la retención; confirmó que allí no hay cobro ni retención)`,
        ].filter(Boolean).join(' | '),
        updated_at: now,
      })
      .eq('id', id)
    return NextResponse.json({
      ok: true,
      released,
      // The appointment is left alone on purpose: the customer was told it is
      // confirmed, and whether to cancel it or charge at the desk is for staff.
      manualSteps: loaded.order.booked_at
        ? [
            'La cita sigue reservada en Mindbody con la nota "Pagado en línea", y al cliente no se le cobró. ' +
            'Avísale, y cancela la cita en Mindbody o corrige la nota y cóbrale en el spa.',
          ]
        : [],
    })
  }

  return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
}
