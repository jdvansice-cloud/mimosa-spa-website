import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { PRIVILEGE_FORMAT } from '@/lib/giftcards/privilege'
import { originLabel } from '@/lib/giftcards/cardOrigin'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const DEFAULT_PAGE_SIZE = 25
const MAX_PAGE_SIZE = 100

/**
 * Lifecycle buckets, mirroring statusLabel() in the issued list UI:
 *   emitida — serial generated here, not yet seen in Mindbody
 *   vendida — the serial exists in Mindbody with balance remaining
 *   usada   — Mindbody reports the balance fully consumed
 */
type Status = 'emitida' | 'vendida' | 'usada'
const STATUSES: Status[] = ['emitida', 'vendida', 'usada']

/** Kind of card: Privilege (bearer cards, own serial series) or every other gift card. */
type Kind = 'privilege' | 'gift'
const KINDS: Kind[] = ['privilege', 'gift']

/** PostgREST `or` values are comma-separated, so a comma would split the filter. */
function escapeForOr(value: string): string {
  return value.replace(/[,()]/g, ' ')
}

export async function GET(request: NextRequest) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const pageSize = Math.min(Math.max(Number(searchParams.get('pageSize')) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE)
  const page = Math.max(Number(searchParams.get('page')) || 1, 1)
  const q = (searchParams.get('q') || '').trim()
  const statusParam = searchParams.get('status')
  const status = STATUSES.includes(statusParam as Status) ? (statusParam as Status) : null
  const kindParam = searchParams.get('kind')
  const kind = KINDS.includes(kindParam as Kind) ? (kindParam as Kind) : null

  // `origin` is a series id or `all`; `configId` is its older name. A branch
  // desk starts on its own series, but a search or an explicit origin looks
  // wider: staff look a card up by serial whatever branch or shop issued it.
  const originParam = searchParams.get('origin') || searchParams.get('configId') || ''
  const originFilter =
    originParam && originParam !== 'all'
      ? originParam
      : originParam === 'all' || q
        ? null
        : ctx.locationConfigId

  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyFilters = <T extends { eq: any; neq: any; or: any; is: any; not: any }>(query: T): T => {
    let q2 = query
    if (originFilter) q2 = q2.eq('gift_card_serial_config_id', originFilter)

    // Staff search by whatever they have in hand: the serial on the card, a
    // name, an email, a phone number, the printed message, a treatment, or a
    // Mindbody id. One box, every text field — nobody should need to know
    // which field the data lived in.
    if (q) {
      const needle = `%${escapeForOr(q)}%`
      q2 = q2.or(
        [
          'serial', 'buyer_name', 'buyer_email', 'buyer_phone',
          'recipient_name', 'recipient_email', 'message', 'treatment_name',
          'notes', 'mindbody_barcode_id', 'mindbody_sale_id',
        ].map(col => `${col}.ilike.${needle}`).join(','),
      )
    }

    if (status === 'emitida') {
      q2 = q2.is('sold_at', null).is('redeemed_at', null)
    } else if (status === 'vendida') {
      q2 = q2.not('sold_at', 'is', null).is('redeemed_at', null)
    } else if (status === 'usada') {
      q2 = q2.not('redeemed_at', 'is', null)
    }

    // gift_cards.format is NOT NULL, so "not Privilege" needs no null branch.
    if (kind === 'privilege') {
      q2 = q2.eq('format', PRIVILEGE_FORMAT)
    } else if (kind === 'gift') {
      q2 = q2.neq('format', PRIVILEGE_FORMAT)
    }
    return q2
  }

  // Count first so the page can be clamped. Asking PostgREST for a range past
  // the end of the result set returns a 416 with no usable body, which is what
  // a stale page number after a filter change would otherwise produce.
  const { count, error: countError } = await applyFilters(
    supabase.from('gift_cards').select('id', { count: 'exact', head: true }),
  )
  if (countError) {
    console.error('gift_cards count error:', countError)
    return NextResponse.json({ error: countError.message }, { status: 500 })
  }

  // Origin labels. If either read fails the list still answers: the cards
  // whose origin cannot be named read "Sin sede".
  const { data: configRows, error: configError } = await supabase
    .from('gift_card_serial_config')
    .select('id, location_name')
    .order('location_name', { ascending: true })
  if (configError) console.error('gift_card_serial_config read error:', configError)
  const configs = (configRows ?? []) as { id: string; location_name: string }[]

  const { data: shopRow, error: shopError } = await supabase
    .from('gc_shop_settings')
    .select('serial_config_id')
    .limit(1)
    .maybeSingle()
  if (shopError) console.error('gc_shop_settings read error:', shopError)
  const shopSeriesId = (shopRow as { serial_config_id: string | null } | null)?.serial_config_id ?? null

  const origins = configs.map(c => ({ id: c.id, label: originLabel(c.id, configs, shopSeriesId) }))
  const ownOrigin = ctx.locationConfigId

  const total = count ?? 0
  const totalPages = Math.max(Math.ceil(total / pageSize), 1)
  const safePage = Math.min(page, totalPages)

  if (total === 0) {
    return NextResponse.json({ data: [], page: 1, pageSize, total: 0, totalPages: 1, origins, ownOrigin })
  }

  const { data, error } = await applyFilters(
    supabase
      .from('gift_cards')
      .select(
        'id, serial, format, buyer_name, recipient_name, amount_cents, gift_treatment_names, gift_card_serial_config_id, issued_at, redeemed_at, sold_at, mindbody_remaining_balance_cents, mindbody_synced_at',
      ),
  )
    .order('issued_at', { ascending: false })
    .range((safePage - 1) * pageSize, safePage * pageSize - 1)

  if (error) {
    console.error('gift_cards list error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const withOrigin = (data ?? []).map(row => ({
    ...row,
    origin: originLabel(row.gift_card_serial_config_id, configs, shopSeriesId),
  }))

  return NextResponse.json({ data: withOrigin, page: safePage, pageSize, total, totalPages, origins, ownOrigin })
}
