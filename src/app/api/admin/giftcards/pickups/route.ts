import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { isStale, mayDoPickupAction, pickupState, type PickupAction, type PickupState } from '@/lib/giftshop/pickup'
import { pickupBranches, pickupSpas } from '@/lib/giftshop/pickupBranches'
import {
  isMissingColumn, purchaseNumber, refundedCardOrders, toPickupRow, type PickupOrderRow,
} from '@/lib/giftshop/pickupRows'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

// gc_orders statuses of a paid purchase (refunded stays listed: a full admin settles it).
const LISTED_STATUS = ['paid', 'fulfilled', 'refunded']
const ACTIONS: PickupAction[] = ['ready', 'delivered', 'undo', 'resend_notice', 'print_options']
const DELIVERED_SHOWN = 200
// A spa filter is a gift_card_serial_config id; anything else would fail the query.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * "Por entregar": the cards to be picked up at a spa, paid and issued.
 *
 *   ?branch=<gift_card_serial_config id>  full admins only; a desk always sees its own spa;
 *                                          a value that is not a uuid is ignored (every spa)
 *   ?state=por_preparar | lista            one state of the cards not yet handed over
 *   ?state=entregada                       the last cards handed over
 *   ?state=todas                           both
 *   (no state)                             every card not yet handed over
 *
 * `pending` counts the cards not yet handed over at that spa (or every spa).
 * `enabled`: pick-up is on (pickupBranches is not empty); the menu shows the
 * entry while it is on or cards are pending. `branches`: the spas a full admin
 * can filter by (none for a desk). `desk`: the caller is a branch desk.
 * `?count=1` (the admin menu): only `{ pending, enabled }`, same scoping,
 * and `{ pending: 0, enabled: false }` without a warning before the migration.
 * Before the migration has added the columns:
 * `{ rows: [], pending: 0, enabled: false, branches: [], desk }`.
 */
export async function GET(request: NextRequest) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = request.nextUrl.searchParams
  const asked = params.get('branch')
  const branch = ctx.locationConfigId || (asked && UUID_RE.test(asked) ? asked : null)
  const wanted = params.get('state')
  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  const base = () => {
    let q = supabase
      .from('gc_orders')
      .select('*')
      .not('pickup_config_id', 'is', null)
      .not('gift_card_id', 'is', null)
      .in('status', LISTED_STATUS)
    if (branch) q = q.eq('pickup_config_id', branch)
    return q
  }

  const pendingRead = await base().is('pickup_delivered_at', null).order('paid_at', { ascending: true })

  if (params.get('count') === '1') {
    if (pendingRead.error) {
      if (isMissingColumn(pendingRead.error)) return NextResponse.json({ pending: 0, enabled: false })
      console.error('pick-up count: gc_orders read error:', pendingRead.error)
      return NextResponse.json({ error: 'No se pudo leer la lista.' }, { status: 500 })
    }
    const spasOn = await pickupBranches(supabase)
    return NextResponse.json({ pending: (pendingRead.data ?? []).length, enabled: spasOn.length > 0 })
  }

  if (pendingRead.error) {
    if (isMissingColumn(pendingRead.error)) {
      console.warn('pick-up list: the pick-up columns are missing (migration not run yet); answering an empty list:', pendingRead.error.message)
      return NextResponse.json({ rows: [], pending: 0, enabled: false, branches: [], desk: !!ctx.locationConfigId })
    }
    console.error('pick-up list: gc_orders read error:', pendingRead.error)
    return NextResponse.json({ error: 'No se pudo leer la lista.' }, { status: 500 })
  }
  const pendingRows = (pendingRead.data ?? []) as PickupOrderRow[]

  let delivered: PickupOrderRow[] = []
  if (wanted === 'entregada' || wanted === 'todas') {
    const { data, error } = await base()
      .not('pickup_delivered_at', 'is', null)
      .order('pickup_delivered_at', { ascending: false })
      .limit(DELIVERED_SHOWN)
    if (error) {
      console.error('pick-up list: delivered read error:', error)
      return NextResponse.json({ error: 'No se pudo leer la lista.' }, { status: 500 })
    }
    delivered = (data ?? []) as PickupOrderRow[]
  }

  const shown =
    wanted === 'entregada' ? delivered
    : wanted === 'todas' ? [...pendingRows, ...delivered]
    : wanted === 'por_preparar' || wanted === 'lista'
      ? pendingRows.filter(r => pickupState(toPickupRow(r, false)) === (wanted as PickupState))
      : pendingRows

  const refunded = await refundedCardOrders(supabase, shown)
  if (!refunded) return NextResponse.json({ error: 'No se pudo leer la lista.' }, { status: 500 })

  const cardIds = shown.map(r => r.gift_card_id).filter((id): id is string => !!id)
  const cards = new Map<string, { serial: string | null; amount_cents: number | null; voided: boolean }>()
  if (cardIds.length > 0) {
    const { data, error } = await supabase.from('gift_cards').select('id, serial, amount_cents, voided_at').in('id', cardIds)
    if (error || !data) {
      console.error('pick-up list: gift_cards read error:', error)
      return NextResponse.json({ error: 'No se pudo leer la lista.' }, { status: 500 })
    }
    for (const c of data) {
      cards.set(c.id as string, { serial: c.serial as string, amount_cents: c.amount_cents as number, voided: !!c.voided_at })
    }
  }
  const spas = await pickupSpas(supabase, shown.map(r => r.pickup_config_id))

  const now = new Date()
  const rows = shown.map(o => {
    const isRefunded = refunded.has(o.id)
    const p = toPickupRow(o, isRefunded)
    const card = cards.get(o.gift_card_id ?? '')
    return {
      id: o.id,
      order_number: purchaseNumber(o),
      card_order_number: o.order_number,
      gift_card_id: o.gift_card_id,
      serial: card?.serial ?? null,
      item_kind: (o.item_kind as string | null) ?? null,
      item_name: (o.item_name as string | null) ?? null,
      treatments: (o.treatment_names as string[] | null) ?? null,
      amount_cents: card?.amount_cents ?? (o.face_value_cents as number | null) ?? (o.total_cents as number | null) ?? null,
      buyer_name: (o.buyer_name as string | null) ?? null,
      buyer_phone: (o.buyer_phone as string | null) ?? null,
      buyer_email: (o.buyer_email as string | null) ?? null,
      recipient_name: (o.recipient_name as string | null) ?? null,
      paid_at: o.paid_at,
      branch_id: o.pickup_config_id ?? null,
      branch_name: spas.get(o.pickup_config_id ?? '')?.name ?? null,
      state: pickupState(p),
      pickup_ready_at: o.pickup_ready_at ?? null,
      pickup_ready_by: o.pickup_ready_by ?? null,
      pickup_delivered_at: o.pickup_delivered_at ?? null,
      pickup_delivered_by: o.pickup_delivered_by ?? null,
      pickup_delivered_to: o.pickup_delivered_to ?? null,
      refunded: isRefunded,
      stale: isStale({ ...p, paid_at: o.paid_at ?? '' }, now),
      notice_not_sent: !!o.pickup_ready_at && !o.pickup_ready_notified_at,
      // The label of a voided card is not switched (the PATCH answers 409).
      may: Object.fromEntries(ACTIONS.map(a => [
        a, a === 'print_options' && card?.voided ? false : mayDoPickupAction(ctx, p, a),
      ])) as Record<PickupAction, boolean>,
    }
  })

  // Never throws: a failed read is "pick-up off" (the waiting cards still list).
  const spasOn = await pickupBranches(supabase)

  return NextResponse.json({
    rows,
    pending: pendingRows.length,
    enabled: spasOn.length > 0,
    branches: ctx.locationConfigId ? [] : spasOn,
    desk: !!ctx.locationConfigId,
  })
}
