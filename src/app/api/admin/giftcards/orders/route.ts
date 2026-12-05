import { NextRequest, NextResponse } from 'next/server'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { onlineSalesGate } from '@/lib/giftcards/onlineSalesGate'

// GET /api/admin/giftcards/orders — online shop orders list. For a full
// admin, and for the desk of the branch these sales are recorded at.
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

  let query = supabase
    .from('gc_orders')
    .select(
      'id, order_number, status, item_name, item_kind, total_cents, buyer_name, buyer_email, recipient_name, mindbody_status, tilopay_method, mindbody_tender, email_sent_at, whatsapp_sent_at, scheduled_send_at, gift_card_id, created_at, paid_at, fulfillment_error, mindbody_error'
    )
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

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  // `access` tells the screen which buttons this admin may use.
  return NextResponse.json({ data, access: gate.access })
}
