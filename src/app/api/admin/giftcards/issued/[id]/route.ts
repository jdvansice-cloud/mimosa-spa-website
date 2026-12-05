import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { mayDoCardAction, type CardAction } from '@/lib/giftcards/cardAccess'
import { originLabel } from '@/lib/giftcards/cardOrigin'
import { PRIVILEGE_BEARER, PRIVILEGE_FORMAT, privilegeExpiresAt, privilegeValueError } from '@/lib/giftcards/privilege'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const CARD_ACTIONS: CardAction[] = [
  'view', 'print', 'sync', 'resend', 'edit', 'void', 'delete', 'mark_sold', 'print_options',
]
const FOREIGN_CARD = 'Esta tarjeta es de otra sede: solo consulta.'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  const { data, error } = await supabase
    .from('gift_cards')
    .select('*')
    .eq('id', id)
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message || 'Not found' }, { status: 404 })
  }

  // Every desk may open any card; what it may change is in `may`.
  const may = Object.fromEntries(
    CARD_ACTIONS.map(action => [action, mayDoCardAction(ctx, data, action)]),
  ) as Record<CardAction, boolean>

  // Resolve the two UUIDs the detail view would otherwise show raw: who
  // issued the card and which sede's serial series it belongs to.
  let issuedByEmail: string | null = null
  if (data.issued_by) {
    const { data: prof } = await supabase
      .from('profiles').select('email').eq('id', data.issued_by).maybeSingle()
    issuedByEmail = prof?.email ?? null
  }
  let locationName: string | null = null
  if (data.gift_card_serial_config_id) {
    const { data: cfg } = await supabase
      .from('gift_card_serial_config')
      .select('location_name, prefix')
      .eq('id', data.gift_card_serial_config_id)
      .maybeSingle()
    locationName = cfg ? `${cfg.location_name} (${cfg.prefix})` : null
  }

  // Origin label. If either read fails the card still answers: it reads "Sin sede".
  const [{ data: configRows, error: configError }, { data: shopRow, error: shopError }] = await Promise.all([
    supabase.from('gift_card_serial_config').select('id, location_name'),
    supabase.from('gc_shop_settings').select('serial_config_id').limit(1).maybeSingle(),
  ])
  if (configError) console.error('gift_card_serial_config read error:', configError)
  if (shopError) console.error('gc_shop_settings read error:', shopError)
  const shopSeriesId = (shopRow as { serial_config_id: string | null } | null)?.serial_config_id ?? null
  const origin = originLabel(
    data.gift_card_serial_config_id,
    (configRows ?? []) as { id: string; location_name: string }[],
    shopSeriesId,
  )

  // The online order this card was sold in, if any: the card page sends its email again.
  // A read that fails is "none": the card still answers, without the button.
  const { data: orderRow, error: orderError } = await supabase
    .from('gc_orders')
    .select('id, scheduled_send_at, email_sent_at')
    .eq('gift_card_id', data.id)
    .limit(1)
    .maybeSingle()
  if (orderError) console.error('gc_orders read error:', orderError)
  const onlineOrder = orderRow
    ? {
        id: orderRow.id as string,
        scheduled_send_at: (orderRow.scheduled_send_at as string | null) ?? null,
        email_sent_at: (orderRow.email_sent_at as string | null) ?? null,
      }
    : null

  return NextResponse.json({
    data: { ...data, issued_by_email: issuedByEmail, location_label: locationName },
    may,
    origin,
    onlineOrder,
  })
}

interface EditPayload {
  buyer_name: string
  buyer_email?: string | null
  buyer_phone?: string | null
  buyer_mindbody_client_id?: number | null
  recipient_name: string
  recipient_email?: string | null
  recipient_mindbody_client_id?: number | null
  amount_cents: number
  gift_treatment_names?: string[] | null
  base_amount_cents?: number | null
  tax_cents?: number | null
  message?: string | null
  print_amount: boolean
  print_message: boolean
  print_recipient: boolean
  print_treatments: boolean
  notes?: string | null
  promotion_id?: string | null
  promotion_name?: string | null
}

/**
 * Edit a card that is still only Emitida. Once Mindbody has registered the
 * sale the amount is money someone paid, so the record freezes — the serial
 * never changes in any case (it's already printed and it's the Mindbody key).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  const { data: card, error: loadError } = await supabase
    .from('gift_cards')
    .select('id, format, gift_card_serial_config_id, issued_at, sold_at, redeemed_at, voided_at')
    .eq('id', id)
    .single()
  if (loadError || !card) {
    return NextResponse.json({ error: loadError?.message || 'Not found' }, { status: 404 })
  }
  if (!mayDoCardAction(ctx, card, 'edit')) {
    return NextResponse.json({ error: FOREIGN_CARD }, { status: 403 })
  }
  if (card.sold_at || card.redeemed_at || card.voided_at) {
    return NextResponse.json(
      { error: 'La Gift Card ya fue vendida en Mindbody; ya no se puede editar.' },
      { status: 409 }
    )
  }

  let body: EditPayload
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (!body.buyer_name?.trim()) {
    return NextResponse.json({ error: 'buyer_name required' }, { status: 400 })
  }
  // The card's kind is fixed at issuance — its serial belongs to that series
  // — so an edit keeps a Privilege card Privilege and a regular card regular.
  // Privilege is a bearer card: no recipient, no dedication.
  const privilege = card.format === PRIVILEGE_FORMAT
  if (!privilege && !body.recipient_name?.trim()) {
    return NextResponse.json({ error: 'recipient_name required' }, { status: 400 })
  }
  if (!Number.isInteger(body.amount_cents) || body.amount_cents <= 0) {
    return NextResponse.json({ error: 'amount_cents must be a positive integer' }, { status: 400 })
  }

  // Fixed denominations only; the sale price lives in Mindbody, not here.
  if (privilege) {
    const problem = privilegeValueError(body.amount_cents)
    if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  }

  const treatmentNames =
    !privilege && Array.isArray(body.gift_treatment_names) && body.gift_treatment_names.length > 0
      ? body.gift_treatment_names.map(s => s.trim()).filter(Boolean)
      : null

  const update: Record<string, unknown> = {
    buyer_name: body.buyer_name.trim(),
    buyer_mindbody_client_id: body.buyer_mindbody_client_id ?? null,
    buyer_email: body.buyer_email?.trim() || null,
    buyer_phone: body.buyer_phone?.trim() || null,
    recipient_name: privilege ? PRIVILEGE_BEARER : body.recipient_name.trim(),
    recipient_mindbody_client_id: privilege ? null : body.recipient_mindbody_client_id ?? null,
    recipient_email: privilege ? null : body.recipient_email?.trim() || null,
    amount_cents: body.amount_cents,
    base_amount_cents: privilege ? null : body.base_amount_cents ?? null,
    tax_cents: privilege ? null : body.tax_cents ?? null,
    gift_treatment_names: treatmentNames,
    message: privilege ? null : body.message?.trim() || null,
    print_amount: !!body.print_amount,
    print_message: privilege ? false : !!body.print_message,
    print_recipient: privilege ? false : !!body.print_recipient,
    print_treatments: privilege ? false : !!body.print_treatments,
    notes: body.notes?.trim() || null,
    promotion_id: privilege ? null : body.promotion_id || null,
    promotion_name: privilege ? null : body.promotion_name?.trim() || null,
  }

  // Switching between Privilege $500 and $1,000 changes the validity, so the
  // expiry follows the card: always counted from the original issue date.
  if (privilege) {
    update.expires_at = privilegeExpiresAt(card.issued_at, body.amount_cents)
  }

  const { data, error } = await supabase
    .from('gift_cards')
    .update(update)
    .eq('id', id)
    .select()
    .single()
  if (error) {
    console.error('gift_cards edit error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ data })
}
