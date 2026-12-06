import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { mayDoPickupAction, pickupState, type PickupAction } from '@/lib/giftshop/pickup'
import { purchaseNumber, refundedCardOrders, toPickupRow, type PickupOrderRow } from '@/lib/giftshop/pickupRows'
import { pickupSpaDetails, sendPickupReadyEmail } from '@/lib/email/pickupReady'
import { getServerSettings } from '@/lib/settings'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const ACTIONS: readonly PickupAction[] = ['ready', 'delivered', 'undo', 'resend_notice']
const FOREIGN_CARD = 'Esta tarjeta es de otra sede: solo consulta.'
const REFUNDED = 'Con reembolso: consultar a la gerencia'
const CHANGED = 'Esta tarjeta ya cambió de estado: actualizar la lista.'
const NOT_PICKUP = 'No es una tarjeta para recoger en el spa.'
const MAX_DELIVERED_TO = 120

/**
 * Move one pick-up card (a gc_orders row): `{ action, deliveredTo? }`.
 *
 *  ready          Por preparar → Lista; tells the buyer by email, once.
 *  delivered      Lista → Entregada; who handed it over and, optionally, to whom.
 *  undo           Entregada → Lista, or Lista → Por preparar (the buyer stays "told").
 *  resend_notice  the ready email again, on a card that is Lista.
 *
 * Who may is mayDoPickupAction alone. Every state change is a guarded update
 * (the condition is in the UPDATE itself), so of two desks pressing at once
 * one wins and the other gets 409, and nothing is sent twice. No Mindbody call.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  let body: { action?: unknown; deliveredTo?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const action = body.action as PickupAction
  if (!ACTIONS.includes(action)) return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
  if (body.deliveredTo != null && typeof body.deliveredTo !== 'string') {
    return NextResponse.json({ error: 'deliveredTo debe ser texto' }, { status: 400 })
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey)
  // '*': before the migration the pick-up columns are simply absent (not a pick-up card).
  const { data: loaded, error: loadError } = await supabase.from('gc_orders').select('*').eq('id', id).maybeSingle()
  if (loadError) {
    console.error('pick-up: gc_orders read error:', loadError)
    return NextResponse.json({ error: 'No se pudo leer la tarjeta.' }, { status: 500 })
  }
  const order = loaded as PickupOrderRow | null
  if (!order || !order.pickup_config_id || !order.gift_card_id) {
    return NextResponse.json({ error: NOT_PICKUP }, { status: 404 })
  }

  const refunds = await refundedCardOrders(supabase, [order])
  if (!refunds) return NextResponse.json({ error: 'No se pudo comprobar si hubo reembolso.' }, { status: 500 })
  const row = toPickupRow(order, refunds.has(order.id))

  if (!mayDoPickupAction(ctx, row, action)) {
    // The rule said no; the message says why. A desk hears nothing about another spa's card.
    if (ctx.locationConfigId && row.pickup_config_id !== ctx.locationConfigId) {
      return NextResponse.json({ error: FOREIGN_CARD }, { status: 403 })
    }
    if (ctx.locationConfigId && (row.refunded || row.order_status === 'refunded')) {
      return NextResponse.json({ error: REFUNDED }, { status: 403 })
    }
    return NextResponse.json({ error: CHANGED }, { status: 409 })
  }

  const now = new Date().toISOString()
  const who = ctx.email ?? 'admin'

  if (action === 'ready') {
    const won = await guardedUpdate(supabase, id, { pickup_ready_at: now, pickup_ready_by: who }, q =>
      q.is('pickup_ready_at', null).is('pickup_delivered_at', null))
    if (won !== true) return won
    // Marked ready again after an undo: the buyer was already told once.
    if (order.pickup_ready_notified_at) return NextResponse.json({ ok: true, noticeSent: false, alreadyNotified: true })
    return NextResponse.json({ ok: true, noticeSent: await notifyBuyer(supabase, order, now) })
  }

  if (action === 'delivered') {
    const to = typeof body.deliveredTo === 'string' ? body.deliveredTo.trim().slice(0, MAX_DELIVERED_TO) : ''
    const won = await guardedUpdate(
      supabase, id,
      { pickup_delivered_at: now, pickup_delivered_by: who, pickup_delivered_to: to || null },
      q => q.is('pickup_delivered_at', null).not('pickup_ready_at', 'is', null),
    )
    return won === true ? NextResponse.json({ ok: true }) : won
  }

  if (action === 'undo') {
    const won =
      pickupState(row) === 'entregada'
        ? await guardedUpdate(
            supabase, id,
            { pickup_delivered_at: null, pickup_delivered_by: null, pickup_delivered_to: null },
            q => q.not('pickup_delivered_at', 'is', null),
          )
        : await guardedUpdate(
            supabase, id,
            { pickup_ready_at: null, pickup_ready_by: null },
            q => q.not('pickup_ready_at', 'is', null).is('pickup_delivered_at', null),
          )
    return won === true ? NextResponse.json({ ok: true }) : won
  }

  // resend_notice: only on a card that is Lista (mayDoPickupAction).
  return NextResponse.json({ ok: true, noticeSent: await notifyBuyer(supabase, order, now) })
}

type Query = ReturnType<ReturnType<SupabaseClient['from']>['update']>

/** true when this request's update took the row; otherwise the answer to give. */
async function guardedUpdate(
  supabase: SupabaseClient,
  id: string,
  patch: Record<string, unknown>,
  guard: (q: Query) => Query,
): Promise<true | NextResponse> {
  const { data, error } = await guard(supabase.from('gc_orders').update(patch).eq('id', id)).select('id')
  if (error) {
    console.error('pick-up: gc_orders update error:', error)
    return NextResponse.json({ error: 'No se pudo guardar.' }, { status: 500 })
  }
  if (!data || data.length === 0) return NextResponse.json({ error: CHANGED }, { status: 409 })
  return true
}

/**
 * The ready email to the buyer (never the recipient), in the order's language,
 * at the address stored on the order. `pickup_ready_notified_at` is set only
 * once it was accepted. Never throws: false when it could not go.
 */
async function notifyBuyer(supabase: SupabaseClient, order: PickupOrderRow, now: string): Promise<boolean> {
  try {
    const to = typeof order.buyer_email === 'string' ? order.buyer_email.trim() : ''
    if (!to) return false
    const { data: spa, error } = await supabase
      .from('gift_card_serial_config')
      .select('*')
      .eq('id', order.pickup_config_id!)
      .maybeSingle()
    if (error || !spa) {
      console.error('pick-up notice: spa could not be read:', error?.message ?? 'no row')
      return false
    }
    const locale = (order.locale as string | null) ?? 'es'
    const details = pickupSpaDetails(spa.mindbody_location_id as number | null, locale, await getServerSettings())
    const sent = await sendPickupReadyEmail({
      to,
      buyerName: (order.buyer_name as string | null) ?? null,
      branchName: String(spa.location_name ?? ''),
      branchAddress: details.address,
      branchHours: details.hours,
      orderNumber: purchaseNumber(order),
      locale,
    })
    if (!sent.ok) {
      console.error(`pick-up notice for ${order.order_number} was not accepted:`, sent.error)
      return false
    }
    const { error: stampError } = await supabase
      .from('gc_orders')
      .update({ pickup_ready_notified_at: now })
      .eq('id', order.id)
    if (stampError) console.error(`pick-up notice for ${order.order_number} went, but was not recorded:`, stampError)
    return true
  } catch (e) {
    console.error(`pick-up notice for ${order.order_number} failed:`, e instanceof Error ? e.message : e)
    return false
  }
}
