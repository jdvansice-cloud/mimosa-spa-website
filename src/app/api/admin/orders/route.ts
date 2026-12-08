import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { ordersAdminClient } from '@/lib/orders/pipeline'
import { attentionFilterFor } from '@/lib/orders/attentionQuery'
import { adminCardSummary, type AdminCardSummary } from '@/lib/orders/giftCardItems'
import { onlineSalesGate } from '@/lib/giftcards/onlineSalesGate'

// GET /api/admin/orders — unified checkout orders (services + gift cards).
// For a full admin, for the desk of the branch online sales are recorded at
// and, to look only, for the desk of the other branch (every order, as a full
// admin sees).
export async function GET(request: NextRequest) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const status = searchParams.get('status')
  const attention = searchParams.get('attention') === '1'
  const limit = Math.min(Number(searchParams.get('limit') || 100), 500)

  const supabase = ordersAdminClient()
  const gate = await onlineSalesGate(supabase, ctx)
  if (gate.refused) return gate.refused
  // `access` tells the screen which buttons this admin may use.
  const access = gate.access

  let query = supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)

  // A branch desk sees the orders recorded at its own branch.
  if (gate.access === 'branch') query = query.eq('location_id', gate.locationId)
  if (status) query = query.eq('status', status)
  // "Needs attention": money behind the order and something left to do
  // (lib/orders/paidStatus.ts). A declined card is not.
  if (attention) query = query.or(await attentionFilterFor(supabase))

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const orders = (data ?? []) as Array<Record<string, unknown> & { id: string; order_number: string }>
  const ids = orders.map(o => o.id)
  if (ids.length === 0) return NextResponse.json({ data: [], access })

  const [itemsRes, paymentsRes, childrenRes] = await Promise.all([
    supabase
      .from('order_items')
      .select('order_id, item_type, name_es, total_cents, appointment_start, gc_serial, mindbody_appointment_ids')
      .in('order_id', ids)
      .order('sort_order'),
    supabase
      .from('order_payments')
      .select('order_id, kind, amount_cents, status, tilopay_tpt, mindbody_tender, gc_barcode')
      .in('order_id', ids),
    // Online gift cards become gc_orders children named <order_number>-G<n>.
    // The whole row, so a column whose migration is still to be run cannot
    // break the list; adminCardSummary keeps what the list shows.
    supabase
      .from('gc_orders')
      .select('*')
      .or(orders.map(o => `order_number.like.${o.order_number}-G%`).join(',')),
  ])
  if (childrenRes.error) console.error('[admin/orders] gc_orders children query failed', childrenRes.error)
  const children: AdminCardSummary[] = (childrenRes.error ? [] : childrenRes.data ?? [])
    .map(row => adminCardSummary(row as Parameters<typeof adminCardSummary>[0]))
  const items = itemsRes.data ?? []
  const payments = paymentsRes.data ?? []

  return NextResponse.json({
    access,
    data: orders.map(o => ({
      ...o,
      items: items.filter(i => i.order_id === o.id),
      payments: payments.filter(p => p.order_id === o.id),
      gift_card_children: children
        .filter(c => c.order_number.startsWith(`${o.order_number}-G`))
        .sort((a, b) => a.order_number.localeCompare(b.order_number, 'en', { numeric: true })),
    })),
  })
}
