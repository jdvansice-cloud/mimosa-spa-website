import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { mayDoCardAction, type CardAction } from '@/lib/giftcards/cardAccess'
import { originLabel } from '@/lib/giftcards/cardOrigin'
import { refundedCardOrders, type PickupOrderRow } from '@/lib/giftshop/pickupRows'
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
  const orderRow = await pickupOrderOf(supabase, data.id)

  // The print page's four switches: exactly when a PATCH of the print options
  // would be accepted (a pick-up card not handed over, see printOptionsOnly).
  // This is the print-options-only path; a full edit goes by `may.edit`.
  may.print_options =
    !!orderRow?.pickup_config_id &&
    !orderRow.pickup_delivered_at &&
    !data.voided_at &&
    (await printOptionsRefusal(supabase, ctx, data, orderRow)) === null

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
    return printOptionsOnly(request, supabase, ctx, card)
  }
  // A body of print options only, on a card to be picked up and not yet handed
  // over, goes the same way for everyone who may edit too (the spec gives it to
  // the pick-up spa's desk and a full admin): a synced online card is "sold",
  // and the label is not money. Any other body is the whole edit, as before.
  if (isPrintOnlyBody(await request.clone().json().catch(() => null))) {
    const order = await pickupOrderOf(supabase, card.id)
    if (order?.pickup_config_id && !order.pickup_delivered_at) {
      return printOptionsOnly(request, supabase, ctx, card, order)
    }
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

const PRINT_KEYS = ['print_amount', 'print_message', 'print_recipient', 'print_treatments'] as const

const isPrintOnlyBody = (body: unknown): boolean =>
  !!body && typeof body === 'object' && !Array.isArray(body) &&
  Object.keys(body).length > 0 &&
  Object.keys(body).every(k => (PRINT_KEYS as readonly string[]).includes(k))

/**
 * The card's online order (gc_orders), read with '*' because the pick-up
 * columns may not exist yet. An order that cannot be read is "not a pick-up card".
 */
async function pickupOrderOf(supabase: SupabaseClient, cardId: string): Promise<PickupOrderRow | null> {
  const { data, error } = await supabase
    .from('gc_orders')
    .select('*')
    .eq('gift_card_id', cardId)
    .limit(1)
    .maybeSingle()
  if (error) console.error('gc_orders read error:', error)
  return (data as PickupOrderRow | null) ?? null
}

/**
 * Who may switch the print options of this card, given its online order: the
 * answer to give when not (null when allowed). Shared by the PATCH and the
 * GET's `may.print_options`.
 */
async function printOptionsRefusal(
  supabase: SupabaseClient,
  ctx: { locationConfigId: string | null },
  card: { gift_card_serial_config_id: string | null },
  order: PickupOrderRow | null,
): Promise<NextResponse | null> {
  const ref = { ...card, pickup_config_id: order?.pickup_config_id ?? null, pickup_delivered_at: order?.pickup_delivered_at ?? null }
  if (!mayDoCardAction(ctx, ref, 'print_options')) {
    return NextResponse.json({ error: FOREIGN_CARD }, { status: 403 })
  }
  if (ctx.locationConfigId && order?.pickup_config_id) {
    const refunded = await refundedCardOrders(supabase, [order])
    if (!refunded) return NextResponse.json({ error: 'No se pudo comprobar si hubo reembolso.' }, { status: 500 })
    if (refunded.has(order.id)) {
      return NextResponse.json({ error: 'Con reembolso: consultar a la gerencia' }, { status: 403 })
    }
  }
  return null
}

/**
 * What a printed pick-up card shows (mayDoCardAction 'print_options'): open to
 * a desk that may not edit the card when the card is to be picked up at that
 * desk's spa and has not been handed over, and to anyone who may edit with a
 * body of print options only. Only the four print fields: a body with any
 * other key is refused and nothing is written. A desk is refused on a refunded
 * purchase, as on the "Por entregar" list; a full admin is not. An online card
 * becomes "sold" as soon as its balance is synced with Mindbody, so the sold
 * card's 409 does not apply here (the label is not money); a voided card is
 * still refused.
 */
async function printOptionsOnly(
  request: NextRequest,
  supabase: SupabaseClient,
  ctx: { locationConfigId: string | null },
  card: { id: string; gift_card_serial_config_id: string | null; voided_at: string | null },
  known?: PickupOrderRow | null,
) {
  const order = known === undefined ? await pickupOrderOf(supabase, card.id) : known
  const refusal = await printOptionsRefusal(supabase, ctx, card, order)
  if (refusal) return refusal

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const keys = Object.keys(body)
  if (keys.some(k => !(PRINT_KEYS as readonly string[]).includes(k))) {
    return NextResponse.json(
      { error: 'En esta tarjeta solo se puede cambiar lo que se imprime.' },
      { status: 403 }
    )
  }
  if (keys.length === 0 || keys.some(k => typeof body[k] !== 'boolean')) {
    return NextResponse.json({ error: 'Opciones de impresión no válidas' }, { status: 400 })
  }
  if (card.voided_at) {
    return NextResponse.json({ error: 'La Gift Card está anulada.' }, { status: 409 })
  }

  const { data, error } = await supabase
    .from('gift_cards')
    .update(Object.fromEntries(keys.map(k => [k, body[k]])))
    .eq('id', card.id)
    .select()
    .single()
  if (error) {
    console.error('gift_cards print options error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ data })
}
