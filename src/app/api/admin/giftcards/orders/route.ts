import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { onlineSalesGate } from '@/lib/giftcards/onlineSalesGate'

// The contact of the buyer and of the recipient is for a desk answering a
// customer: who bought, who it is for, and where the gift was sent.
const LIST_COLUMNS =
  'id, order_number, status, item_name, item_kind, total_cents, buyer_name, buyer_email, buyer_phone, recipient_name, recipient_email, recipient_phone, mindbody_status, tilopay_method, mindbody_tender, email_sent_at, delivery_whatsapp, whatsapp_sent_at, whatsapp_error, scheduled_send_at, gift_card_id, created_at, paid_at, fulfillment_error, mindbody_error'
/** What became of a WhatsApp gift: arrived, and whether the buyer was told of a failure (lib/giftshop/whatsappState.ts). */
const DELIVERY_COLUMNS = 'whatsapp_delivered_at, whatsapp_failure_notified_at'

// GET /api/admin/giftcards/orders — online shop orders list. For a full
// admin, for the desk of the branch these sales are recorded at and, to look
// only, for the desk of the other branch (every card, as a full admin sees).
export async function GET(request: NextRequest) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const status = searchParams.get('status')
  const qRaw = searchParams.get('q')
  const q = qRaw && /^[A-Za-z0-9-]{1,40}$/.test(qRaw) ? qRaw : null
  const limit = Math.min(Number(searchParams.get('limit') || 100), 500)

  const supabase = giftshopAdminClient()
  const gate = await onlineSalesGate(supabase, ctx)
  if (gate.refused) return gate.refused

  const read = (columns: string) => {
    let query = supabase
      .from('gc_orders')
      .select(columns)
      .order('created_at', { ascending: false })
      .limit(limit)
    // A branch desk sees the cards recorded at its own branch: those that carry
    // it, and those that carry none (a card bought alone, recorded at the shop's
    // branch, which is the desk's: lib/giftcards/onlineSalesAccess.ts).
    if (gate.access === 'branch') {
      query = query.or(`mindbody_location_id.is.null,mindbody_location_id.eq.${gate.locationId}`)
    }
    if (status) query = query.eq('status', status)
    if (q) query = query.ilike('order_number', `%${q}%`)
    return query
  }

  let { data, error } = await read(`${LIST_COLUMNS}, ${DELIVERY_COLUMNS}`)
  // The two delivery columns come with migration 20261207_gc_whatsapp_delivery.
  // On a database where it has not run, a read that names them is refused
  // whole (42703, undefined column): the list is read again without them, and
  // shows a WhatsApp as sent or failed, never as delivered.
  if (error?.code === '42703') ({ data, error } = await read(LIST_COLUMNS))
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  // `access` tells the screen which buttons this admin may use.
  return NextResponse.json({ data, access: gate.access })
}
