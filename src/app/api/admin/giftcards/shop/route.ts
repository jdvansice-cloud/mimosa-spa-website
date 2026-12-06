import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/auth/require-admin'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { giftshopAdminClient, GIFTSHOP_TAG } from '@/lib/giftshop/data'
import { getGiftCardProducts } from '@/lib/booking/mindbody'
import {
  toMbGiftCardProduct,
  shopValuesFromProduct,
  divergenceFromProduct,
  defaultSoldOn,
  treatmentsCardSetting,
  treatmentsCardChanged,
  type MbGiftCardProduct,
} from '@/lib/giftshop/mindbodyProducts'
import { validityMonthsOf } from '@/lib/giftshop/validity'

// A change here must show on the very next visit to the shop. With the 'max'
// profile the next visitor is still served the old catalogue once, so a card
// just hidden (or the shop just switched off) stays on screen until a second
// visit. `expire: 0` makes that next visit wait for the fresh data instead.
const refreshShop = () => revalidateTag(GIFTSHOP_TAG, { expire: 0 })

/** The gift cards configured in Mindbody, or null when Mindbody can't be reached. */
async function loadMindbodyGiftCards(): Promise<MbGiftCardProduct[] | null> {
  try {
    const raw = await getGiftCardProducts()
    return raw.map(toMbGiftCardProduct)
  } catch (e) {
    console.error('admin shop: could not list Mindbody gift cards', e)
    return null
  }
}

// Admin: shop settings + catalog management.
export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied

  const supabase = giftshopAdminClient()
  const [{ data: settings }, { data: catalog }, mindbodyProducts] = await Promise.all([
    supabase.from('gc_shop_settings').select('*').eq('id', 1).single(),
    supabase.from('gc_catalog_items').select('*').order('sort_order', { ascending: true }),
    loadMindbodyGiftCards(),
  ])
  // mindbodyProducts: null = Mindbody unreachable (the page falls back to typing the ID).
  return NextResponse.json({ settings, catalog, mindbodyProducts })
}

// POST { mindbodyGiftCardId } — add a Mindbody gift card to the shop as a new
// item. It takes the card's name, value and price from Mindbody and starts
// hidden; the admin shows it when the campaign opens and hides it when it ends.
export async function POST(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied

  const body = await request.json().catch(() => ({}))
  const mbId = Number(body.mindbodyGiftCardId)
  if (!Number.isInteger(mbId) || mbId <= 0) {
    return NextResponse.json({ error: 'Elige una gift card de Mindbody.' }, { status: 400 })
  }

  const products = await loadMindbodyGiftCards()
  if (!products) {
    return NextResponse.json({ error: 'No se pudo consultar Mindbody. Intenta de nuevo.' }, { status: 503 })
  }
  const product = products.find(p => p.id === mbId)
  if (!product) {
    return NextResponse.json({ error: 'Esa gift card ya no existe en Mindbody.' }, { status: 404 })
  }
  const values = shopValuesFromProduct(product)
  if (!values.ok) return NextResponse.json({ error: values.error }, { status: 400 })

  const supabase = giftshopAdminClient()
  const { data: existing } = await supabase
    .from('gc_catalog_items')
    .select('id, name_es, sort_order, mindbody_giftcard_id')
  if ((existing ?? []).some(i => Number(i.mindbody_giftcard_id) === mbId)) {
    return NextResponse.json({ error: `"${product.name}" ya está en el catálogo.` }, { status: 409 })
  }
  const nextSort = Math.max(0, ...(existing ?? []).map(i => Number(i.sort_order) || 0)) + 1

  const { data: created, error } = await supabase
    .from('gc_catalog_items')
    .insert({
      kind: 'monetary',
      name_es: product.name,
      name_en: product.name,
      amount_cents: values.amount_cents,
      sale_amount_cents: values.sale_amount_cents,
      mindbody_giftcard_id: mbId,
      default_design_slug: 'general',
      sort_order: nextSort,
      is_active: false,
      // Privilege membership cards are offered on the Privilege page. Written
      // only for those, so ordinary cards can be added before migration 20261202.
      ...(defaultSoldOn(product.name) === 'privilege' ? { sold_on: 'privilege' } : {}),
    })
    .select('id')
    .single()
  if (error || !created) {
    const missingColumn = /sold_on/.test(error?.message ?? '')
    return NextResponse.json(
      {
        error: missingColumn
          ? 'Falta aplicar la migración 20261202 (columna sold_on) antes de agregar tarjetas Privilege.'
          : error?.message ?? 'No se pudo crear el artículo.',
      },
      { status: 500 }
    )
  }

  refreshShop()
  return NextResponse.json({ ok: true, id: created.id })
}

// PUT { settings?: {...}, item?: { id, ...fields } }
export async function PUT(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied

  const body = await request.json().catch(() => ({}))
  const supabase = giftshopAdminClient()

  if (body.settings) {
    const s = body.settings
    // Only a page that loaded the column sends the key; without it the update
    // is the same as before, nothing extra is read and Mindbody is not called.
    // The page sends the whole settings object on every save, so the choice is
    // checked only when it differs from the stored one: switching the shop off
    // must not depend on Mindbody being up or on the stored card still fitting.
    // The stored row is read with '*' because the column may not exist yet.
    let treatmentsCard: { treatments_mindbody_giftcard_id?: number | null } = {}
    if ('treatments_mindbody_giftcard_id' in s) {
      const raw = s.treatments_mindbody_giftcard_id
      const { data: stored } = await supabase.from('gc_shop_settings').select('*').eq('id', 1).single()
      if (treatmentsCardChanged(raw, stored?.treatments_mindbody_giftcard_id)) {
        const empty = raw == null || raw === ''
        const checked = treatmentsCardSetting(raw, empty ? [] : await loadMindbodyGiftCards())
        if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: checked.status })
        treatmentsCard = { treatments_mindbody_giftcard_id: checked.value }
      }
    }
    // Pick-up at a spa. The page sends the whole settings object on every save,
    // so the key is a write only when it differs from the stored value: an
    // unchanged value (any desk) is ignored and the rest saves as before. A
    // change is for full admins only (a branch desk is also role 'admin' and
    // passes requireAdmin). When the stored row has no such column (migration
    // pending) nothing at all is saved: a clear answer beats half a save.
    let pickup: { pickup_enabled?: boolean } = {}
    if ('pickup_enabled' in s) {
      const { data: stored, error: storedError } = await supabase.from('gc_shop_settings').select('*').eq('id', 1).single()
      if (storedError || !stored) {
        return NextResponse.json({ error: storedError?.message ?? 'No se pudieron leer los ajustes de la tienda.' }, { status: 500 })
      }
      if (!('pickup_enabled' in stored)) {
        return NextResponse.json(
          { error: 'Falta aplicar la migración de entrega en el spa en Supabase (columna pickup_enabled). No se guardó ningún cambio.' },
          { status: 409 }
        )
      }
      if (!!s.pickup_enabled !== !!stored.pickup_enabled) {
        const ctx = await getGiftCardAdminContext()
        if (!ctx || ctx.locationConfigId) {
          return NextResponse.json({ error: 'Solo la gerencia cambia la entrega en el spa.' }, { status: 403 })
        }
        pickup = { pickup_enabled: !!s.pickup_enabled }
      }
    }
    const { error } = await supabase
      .from('gc_shop_settings')
      .update({
        shop_enabled: !!s.shop_enabled,
        hero_banner_es: s.hero_banner_es ?? null,
        hero_banner_en: s.hero_banner_en ?? null,
        occasion_slug: s.occasion_slug ?? null,
        default_mindbody_location_id: Number(s.default_mindbody_location_id ?? 1),
        serial_config_id: s.serial_config_id || null,
        whatsapp_delivery_enabled: !!s.whatsapp_delivery_enabled,
        notify_email: s.notify_email ?? null,
        ...treatmentsCard,
        ...pickup,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  if (body.item?.id) {
    const i = body.item
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    for (const f of [
      'name_es', 'name_en', 'description_es', 'description_en', 'amount_cents', 'sale_amount_cents',
      'treatment_names', 'image_url', 'default_design_slug', 'mindbody_giftcard_id',
      'mindbody_layout_id', 'badge_es', 'badge_en', 'sort_order', 'is_active',
    ]) {
      if (f in i) patch[f] = i[f]
    }
    // Which page offers the item: the gift card shop or the Privilege page.
    if ('sold_on' in i) {
      if (i.sold_on !== 'giftcards' && i.sold_on !== 'privilege') {
        return NextResponse.json({ error: 'Página de venta no válida.' }, { status: 400 })
      }
      patch.sold_on = i.sold_on
    }
    // Months a card bought online is valid; empty = one year.
    if ('validity_months' in i) {
      const raw = i.validity_months
      const months = raw == null || raw === '' ? null : validityMonthsOf(raw)
      if (raw != null && raw !== '' && months == null) {
        return NextResponse.json({ error: 'La vigencia debe ser un número de meses entre 1 y 60.' }, { status: 400 })
      }
      patch.validity_months = months
    }
    for (const f of ['name_es', 'name_en'] as const) {
      if (f in patch && !String(patch[f] ?? '').trim()) {
        return NextResponse.json({ error: 'El nombre no puede quedar vacío.' }, { status: 400 })
      }
    }

    const touchesMoney = 'amount_cents' in i || 'sale_amount_cents' in i || 'mindbody_giftcard_id' in i
    if (touchesMoney) {
      const { data: cur } = await supabase
        .from('gc_catalog_items')
        .select('kind, amount_cents, sale_amount_cents, mindbody_giftcard_id')
        .eq('id', i.id)
        .maybeSingle()
      const kind = i.kind ?? cur?.kind
      if (kind === 'experience') {
        // Experiences carry ITBMS on their own price; no sale price, no adoption.
        if ('sale_amount_cents' in i) patch.sale_amount_cents = null
      } else if (cur) {
        // A monetary item linked to a Mindbody gift card takes its value and
        // price from that card: Mindbody issues the card at ITS value whatever
        // we charge, so the shop must show the same numbers.
        const linkedId =
          'mindbody_giftcard_id' in i
            ? (i.mindbody_giftcard_id == null ? null : Number(i.mindbody_giftcard_id))
            : (cur.mindbody_giftcard_id == null ? null : Number(cur.mindbody_giftcard_id))
        if (linkedId != null) {
          const products = await loadMindbodyGiftCards()
          if (!products) {
            return NextResponse.json({ error: 'No se pudo consultar Mindbody. Intenta de nuevo.' }, { status: 503 })
          }
          const product = products.find(p => p.id === linkedId)
          if (!product) {
            return NextResponse.json({ error: `El ID ${linkedId} no existe entre las gift cards de Mindbody.` }, { status: 400 })
          }
          const values = shopValuesFromProduct(product)
          if (!values.ok) return NextResponse.json({ error: values.error }, { status: 400 })

          if ('mindbody_giftcard_id' in i) {
            // (Re)linking adopts Mindbody's numbers — also how a price change made in Mindbody is pulled in.
            patch.amount_cents = values.amount_cents
            patch.sale_amount_cents = values.sale_amount_cents
          } else {
            const next = {
              amount_cents: Number('amount_cents' in i ? i.amount_cents : cur.amount_cents),
              sale_amount_cents: ('sale_amount_cents' in i ? i.sale_amount_cents : cur.sale_amount_cents) as number | null,
            }
            const diff = divergenceFromProduct(next, product)
            if (diff) {
              return NextResponse.json(
                { error: `${diff} Cambia el valor o el precio en Mindbody y vuelve a elegir la gift card aquí.` },
                { status: 400 }
              )
            }
          }
        }
      }
    }

    const { error } = await supabase.from('gc_catalog_items').update(patch).eq('id', i.id)
    if (error) {
      const missingColumn = /sold_on|validity_months/.test(error.message)
      return NextResponse.json(
        { error: missingColumn ? 'Falta aplicar la migración 20261202 en Supabase (columnas sold_on y validity_months).' : error.message },
        { status: 500 }
      )
    }
  }

  refreshShop()
  return NextResponse.json({ ok: true })
}
