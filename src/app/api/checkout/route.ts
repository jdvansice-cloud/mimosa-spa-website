import { NextRequest, NextResponse } from 'next/server'
import { createTilopayPayment, isTilopayConfigured } from '@/lib/payments/tilopay'
import { checkRateLimit, getClientIdentifier, RATE_LIMIT_AUTH } from '@/lib/booking/rate-limit'
import { getGiftCardBalance, getPricingOptionForSessionType } from '@/lib/booking/mindbody'
import { SITE_URL } from '@/lib/nav'
import { ordersAdminClient, runPaidOrderPipeline } from '@/lib/orders/pipeline'
import { computeOrderTotals } from '@/lib/orders/totals'
import { asDiscountPercent } from '@/lib/orders/onlineDiscount'
import { validatePromoCode } from '@/lib/orders/promo'
import type { OrderItemInput } from '@/lib/orders/types'
import { signOrderNumber } from '@/lib/giftshop/sign'
import {
  buildGiftCardLine, buildTreatmentCardLine, giftCardItemExtras,
  TREATMENT_CARD_PRICE_CHANGED, TREATMENT_CARD_UNAVAILABLE,
  type BagGiftCardInput, type CatalogItemLite, type GiftCardLine,
} from '@/lib/orders/giftCardItems'
import { loadTreatmentCardOptions, panamaToday, readTreatmentsCardId } from '@/lib/giftshop/treatmentOptions'
import type { TreatmentCardOptions } from '@/lib/giftshop/treatmentCard'
import { pickupBranches } from '@/lib/giftshop/pickupBranches'
import { cleanSenderName, senderNameAvailable } from '@/lib/giftshop/senderName'
import { sessionClientId } from '@/lib/portal/ownClient'

/**
 * POST /api/checkout — create a unified order (services + gift cards) and
 * start the prepay flow. Never trusts client prices: services are re-priced
 * from Mindbody, gift cards from gc_catalog_items, treatment gift cards from
 * treatment_settings and promotions (refused if the bag showed another total). Returns either
 * { url } (Tilopay hosted checkout for the card portion) or
 * { paid: true, redirect } (gift cards covered everything).
 *
 * "Paga en el spa" bookings never hit this route — they keep using
 * POST /api/mindbody/book directly.
 */

interface SessionInput {
  services: Array<{ sessionTypeId: number; isAddon?: boolean }>
  staffId?: number
  staffRequested?: boolean
  startDateTime: string
}

type GiftCardInput = BagGiftCardInput

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The order line every priced gift card shares, catalogue or treatments. */
function giftCardLineItem(line: GiftCardLine): OrderItemInput {
  return {
    itemType: 'gift_card',
    quantity: 1,
    nameEs: line.nameEs,
    nameEn: line.nameEn,
    unitPriceCents: line.unitPriceCents, // tax-inclusive, on the sale price when set
    taxRateCode: line.taxRateCode,
    gcRecipientName: line.recipientName,
    gcRecipientEmail: line.recipientEmail ?? undefined,
    gcRecipientPhone: line.recipientPhone ?? undefined,
    gcDeliveryMethod: line.deliveryMethod,
    gcMessage: line.message ?? undefined,
    gcDeliveryDate: line.deliveryDate ?? undefined,
    gcDesignSlug: line.designSlug,
    gcFaceValueCents: line.faceValueCents,
    gcPickupConfigId: line.pickupConfigId ?? undefined,
    gcFromName: line.fromName ?? undefined,
  }
}

export async function POST(request: NextRequest) {
  const rl = checkRateLimit(`checkout:${getClientIdentifier(request)}`, RATE_LIMIT_AUTH)
  if (!rl.success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return NextResponse.json({ ok: true }) // honeypot
  }
  // A couples appointment is always paid at the spa (spec 2026-12-09 couples
  // §8.5): checkout never offers it online, so one here was sent by hand.
  // Refused before anything is read, written or charged.
  if (body.session && typeof body.session === 'object' && (body.session as { couples?: unknown }).couples) {
    return NextResponse.json({ error: 'La cita en pareja se paga en el spa.', reason: 'couples' }, { status: 400 })
  }

  const supabase = ordersAdminClient()
  const settingsRes = await supabase
    .from('checkout_settings').select('checkout_enabled, services_enabled').eq('id', 1).single()
  let settings: { checkout_enabled?: boolean; services_enabled?: boolean } | null = settingsRes.data
  if (settingsRes.error && /services_enabled/.test(settingsRes.error.message ?? '')) {
    // Migration 20261102 not applied yet: sell gift cards only, services stay off.
    const legacy = await supabase
      .from('checkout_settings').select('checkout_enabled').eq('id', 1).single()
    settings = legacy.data
  }
  if (!settings?.checkout_enabled) {
    return NextResponse.json({ error: 'El pago en línea no está disponible todavía.' }, { status: 503 })
  }
  // Prepaid treatments have their own switch (the widget gate is a convenience;
  // this is the guarantee). Gift-card-only bags are unaffected.
  const servicesEnabled = settings?.services_enabled === true
  const wantsServices = !!body.session
    && Array.isArray((body.session as SessionInput).services)
    && (body.session as SessionInput).services.length > 0
  if (wantsServices && !servicesEnabled) {
    return NextResponse.json({ error: 'El pago en línea de servicios no está disponible todavía.' }, { status: 503 })
  }

  const locale = body.locale === 'en' ? 'en' : 'es'
  const session = (body.session ?? null) as SessionInput | null
  const giftCards = Array.isArray(body.giftCards) ? (body.giftCards as GiftCardInput[]) : []
  if (giftCards.length > 10) {
    return NextResponse.json({ error: 'Máximo 10 gift cards por pedido' }, { status: 400 })
  }

  // A bag with a service belongs to the spa delivering it. A gift-card-only
  // order has no physical location, so it takes the gift shop's configured
  // sales location — the same one purchaseGiftCard posts to, keeping our
  // order record and the Mindbody sale on the same branch.
  const { data: gcSettings } = await supabase
    .from('gc_shop_settings')
    .select('shop_enabled, whatsapp_delivery_enabled, default_mindbody_location_id')
    .eq('id', 1)
    .maybeSingle()
  const locationId = session
    ? Number(body.locationId) || 1
    : gcSettings?.default_mindbody_location_id ?? 1
  const redemptions = Array.isArray(body.redemptions)
    ? (body.redemptions as Array<{ barcode: string }>).map(r => String(r.barcode).trim()).filter(Boolean).slice(0, 3)
    : []

  const buyerName = String(body.buyerName || '').trim().slice(0, 120)
  const buyerEmail = String(body.buyerEmail || '').trim().toLowerCase().slice(0, 160)
  const buyerPhone = body.buyerPhone ? String(body.buyerPhone).replace(/\D/g, '').slice(0, 20) : null
  if (!buyerName || !EMAIL_RE.test(buyerEmail)) {
    return NextResponse.json({ error: 'Nombre y correo válidos son requeridos' }, { status: 400 })
  }

  const hasServices = !!session && session.services?.length > 0
  if (!hasServices && giftCards.length === 0) {
    return NextResponse.json({ error: 'La bolsa está vacía' }, { status: 400 })
  }

  // Services are booked for the client signed in, never for one the request
  // names: the pipeline books the order for this client. A gift-card-only
  // order is unchanged: it keeps the id the bag sends, and nothing is booked.
  let clientId: number | null = body.clientId ? Number(body.clientId) : null
  if (hasServices) {
    try {
      clientId = await sessionClientId()
    } catch (e) {
      console.error('Checkout: could not read the linked client:', e instanceof Error ? e.message : e)
      return NextResponse.json({ error: 'Error al obtener perfil' }, { status: 500 })
    }
    if (!clientId) {
      return NextResponse.json({ error: 'Se requiere iniciar sesión para reservar servicios' }, { status: 401 })
    }
  }

  // ---- Gift-card gates: shop switch and per-buyer abuse guard ----
  if (giftCards.length > 0) {
    if (gcSettings?.shop_enabled !== true) {
      return NextResponse.json({ error: 'La tienda de gift cards no está disponible todavía.' }, { status: 503 })
    }
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const { count } = await supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('buyer_email', buyerEmail)
      .in('status', ['draft', 'totals_verified'])
      .gte('created_at', since)
    if ((count ?? 0) >= 5) {
      return NextResponse.json({ error: 'Demasiados intentos. Espera unos minutos.' }, { status: 429 })
    }
  }

  // ---- Server-side re-pricing ----
  const items: Array<OrderItemInput & { programId?: number }> = []

  if (hasServices) {
    const svcRes = await fetch(
      `${request.nextUrl.origin}/api/mindbody/services?locationId=${locationId}&type=all`,
      { headers: { 'x-internal-staff-resolution': '1' } }
    )
    const svcJson = await svcRes.json().catch(() => ({}))
    const catalog: Array<{ Id: number; Name: string; Price: number; ProgramId?: number; Duration?: number }> =
      svcJson.services ?? svcJson.Services ?? []
    for (const s of session!.services) {
      const match = catalog.find(c => c.Id === Number(s.sessionTypeId))
      // The widget feed strips included ITBMS for display — the pricing
      // option carries the RAW inclusive price checkout must charge, plus
      // the id the posting job needs to settle the appointment.
      const pricing = await getPricingOptionForSessionType(Number(s.sessionTypeId), locationId)
      if (!match || !pricing) {
        return NextResponse.json(
          { error: 'Un servicio de tu bolsa ya no está disponible. Actualiza la página.' },
          { status: 409 }
        )
      }
      items.push({
        itemType: 'service',
        quantity: 1,
        nameEs: match.Name,
        nameEn: match.Name,
        unitPriceCents: pricing.priceCents, // tax-inclusive, exact
        taxRateCode: '01',
        mindbodySessionTypeId: match.Id,
        mindbodyPricingOptionId: pricing.pricingOptionId,
        staffId: session!.staffId,
        staffRequested: !!session!.staffRequested,
        appointmentStart: session!.startDateTime,
        durationMinutes: match.Duration,
        isAddon: !!s.isAddon,
        programId: match.ProgramId,
      })
    }
  }

  if (giftCards.length > 0) {
    const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' })
    // A treatment card carries a selection and no catalogue item.
    const isTreatmentCard = (g: GiftCardInput) => g.selection !== undefined
    const ids = [...new Set(giftCards.filter(g => !isTreatmentCard(g)).map(g => g.catalogItemId))]
    const catalogById = new Map<string, CatalogItemLite>()
    if (ids.length > 0) {
      const { data: rows } = await supabase
        .from('gc_catalog_items')
        .select('id, kind, name_es, name_en, amount_cents, sale_amount_cents, treatment_names, default_design_slug, is_active')
        .in('id', ids)
      for (const r of rows ?? []) catalogById.set(r.id as string, r as CatalogItemLite)
    }
    // Read only when the bag holds a treatment card, so a purchase without one
    // reads and writes exactly what it did before treatment cards existed.
    let treatmentOptions: TreatmentCardOptions | null = null
    // Panama's date, so a promotion bought on its last evening there still counts.
    const treatmentToday = panamaToday()
    // The spas that offer pick-up, read again here (the bag's choice is not
    // trusted) and only when a card asks for pick-up: a bag without one reads
    // exactly what it did before pick-up existed. None = every pick-up refused.
    const pickupIds = giftCards.some(g => g.deliveryMethod === 'pickup')
      ? (await pickupBranches(supabase)).map(b => b.id)
      : []
    // Whether the database has the sender-name columns (their migration is run by
    // hand). Asked once for the whole bag, and only when a card sends a name: a bag
    // without one reads and writes exactly what it did before. Until the columns
    // exist, a name sent by the browser is dropped, so the inserts are unchanged.
    const sendsSenderName = giftCards.some(g => cleanSenderName(g.fromName) !== null)
    const senderNameOk = sendsSenderName ? await senderNameAvailable(supabase) : false
    for (const g of giftCards) {
      const fromName = senderNameOk ? g.fromName : undefined
      const designSlug = typeof g.designSlug === 'string' && /^[a-z0-9-]{1,40}$/.test(g.designSlug)
        ? g.designSlug : undefined

      if (isTreatmentCard(g)) {
        if (!treatmentOptions) {
          // Sold only once the owner has filled in the Mindbody card they are sold as.
          // An unreadable setting counts as not filled in: nothing is charged.
          const shopCard = await readTreatmentsCardId(supabase)
          if (!shopCard.ok || shopCard.cardId === null) {
            return NextResponse.json({ error: 'Gift card no disponible' }, { status: 409 })
          }
          try {
            treatmentOptions = await loadTreatmentCardOptions(supabase, treatmentToday)
          } catch (e) {
            // Answered like an unreadable catalogue: nothing is charged and no order is made.
            console.error('treatment card options read failed:', e)
            return NextResponse.json({ error: 'Gift card no disponible' }, { status: 409 })
          }
        }
        const built = buildTreatmentCardLine({ ...g, designSlug, fromName }, treatmentOptions, {
          whatsappEnabled: gcSettings?.whatsapp_delivery_enabled === true, todayIso: treatmentToday, pickupBranches: pickupIds,
        })
        if (!built.ok) {
          const stale = built.error === TREATMENT_CARD_UNAVAILABLE || built.error === TREATMENT_CARD_PRICE_CHANGED
          return NextResponse.json({ error: built.error }, { status: stale ? 409 : 400 })
        }
        const line = built.line
        items.push({
          ...giftCardLineItem(line),
          gcKind: 'treatments',
          gcTreatmentNames: line.treatmentNames ?? undefined,
          gcPromotionId: line.promotionId ?? undefined,
          gcPromotionName: line.promotionName ?? undefined,
        })
        continue
      }

      const built = buildGiftCardLine(
        { ...g, designSlug, fromName },
        g.catalogItemId === undefined ? undefined : catalogById.get(g.catalogItemId),
        { whatsappEnabled: gcSettings?.whatsapp_delivery_enabled === true, todayIso, pickupBranches: pickupIds }
      )
      if (!built.ok) {
        return NextResponse.json(
          { error: built.error },
          { status: built.error === 'Gift card no disponible' ? 409 : 400 }
        )
      }
      items.push({ ...giftCardLineItem(built.line), gcCatalogItemId: built.line.catalogItemId ?? undefined })
    }
  }

  // ---- Discounts: promo code wins over the site-wide online discount ----
  let discountByLine: number[] | undefined
  let promoId: string | null = null
  let promoCode: string | null = null
  const customerKey = clientId ? String(clientId) : buyerEmail

  if (typeof body.promoCode === 'string' && body.promoCode.trim()) {
    const promo = await validatePromoCode(supabase, { code: body.promoCode, items, customerKey })
    if (!promo.ok) {
      return NextResponse.json({ error: 'Código inválido', promoRejection: promo.rejection }, { status: 422 })
    }
    discountByLine = promo.discountByLineCents
    promoId = promo.promo!.id
    promoCode = promo.promo!.code
  } else if (hasServices) {
    const { data: site } = await supabase
      .from('site_settings').select('online_discount_active, online_discount_percent').limit(1).maybeSingle()
    // Only a percent from 0 to 100 is a discount: anything else stored there takes nothing off.
    const pct = site?.online_discount_active ? (asDiscountPercent(site.online_discount_percent) ?? 0) : 0
    if (pct > 0) {
      discountByLine = items.map(it =>
        it.itemType === 'service' ? Math.round((it.unitPriceCents * it.quantity * pct) / 100) : 0
      )
    }
  }

  const totals = computeOrderTotals(items, discountByLine)

  // ---- Gift-card redemptions pay for SERVICES only (never for new cards) ----
  const serviceTotalCents = totals.lines
    .filter(l => l.itemType === 'service')
    .reduce((s, l) => s + l.totalCents, 0)
  const gcPayments: Array<{ barcode: string; amountCents: number; balanceCents: number }> = []
  let remainingForGc = serviceTotalCents
  for (const barcode of redemptions) {
    if (remainingForGc <= 0) break
    const bal = await getGiftCardBalance(barcode)
    const balanceCents = Math.round((bal?.RemainingBalance ?? 0) * 100)
    if (balanceCents <= 0) {
      return NextResponse.json({ error: `La gift card ${barcode} no tiene saldo disponible.` }, { status: 422 })
    }
    const applied = Math.min(balanceCents, remainingForGc)
    gcPayments.push({ barcode, amountCents: applied, balanceCents })
    remainingForGc -= applied
  }
  const gcTenderCents = gcPayments.reduce((s, p) => s + p.amountCents, 0)
  const cardCents = totals.totalCents - gcTenderCents

  if (cardCents > 0 && !isTilopayConfigured()) {
    return NextResponse.json({ error: 'El pago con tarjeta no está disponible todavía.' }, { status: 503 })
  }

  // ---- Persist the order ----
  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .insert({
      status: 'totals_verified',
      totals_verified_at: new Date().toISOString(),
      mindbody_client_id: clientId ? String(clientId) : null,
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      buyer_phone: buyerPhone,
      locale,
      marketing_opt_in: !!body.marketingOptIn,
      location_id: locationId,
      subtotal_cents: totals.subtotalCents,
      discount_cents: totals.discountCents,
      tax_cents: totals.taxCents,
      total_cents: totals.totalCents,
      promo_code_id: promoId,
      promo_code: promoCode,
    })
    .select('id, order_number')
    .single()
  if (orderErr || !order) {
    console.error('orders insert failed:', orderErr)
    return NextResponse.json({ error: 'Error al crear el pedido' }, { status: 500 })
  }

  const itemRows = totals.lines.map((l, i) => ({
    order_id: order.id,
    item_type: l.itemType,
    quantity: l.quantity,
    name_es: l.nameEs,
    name_en: l.nameEn ?? null,
    unit_price_cents: l.unitPriceCents,
    discount_cents: l.discountCents,
    tax_rate_code: l.taxRateCode,
    tax_cents: l.taxCents,
    total_cents: l.totalCents,
    mindbody_session_type_id: l.mindbodySessionTypeId ?? null,
    mindbody_pricing_option_id: l.mindbodyPricingOptionId ?? null,
    staff_id: l.staffId ?? null,
    staff_requested: !!l.staffRequested,
    appointment_start: l.appointmentStart
      ? (/[Z]$|[+-]\d{2}:\d{2}$/.test(l.appointmentStart) ? l.appointmentStart : `${l.appointmentStart}-05:00`)
      : null,
    duration_minutes: l.durationMinutes ?? null,
    is_addon: !!l.isAddon,
    gc_catalog_item_id: l.gcCatalogItemId ?? null,
    gc_recipient_name: l.gcRecipientName ?? null,
    gc_recipient_email: l.gcRecipientEmail ?? null,
    gc_message: l.gcMessage ?? null,
    gc_delivery_date: l.gcDeliveryDate ?? null,
    ...giftCardItemExtras(l),
    sort_order: i,
  }))
  const { error: itemsErr } = await supabase.from('order_items').insert(itemRows)
  if (itemsErr) {
    console.error('order_items insert failed:', itemsErr)
    return NextResponse.json({ error: 'Error al crear el pedido' }, { status: 500 })
  }

  const paymentRows: Array<Record<string, unknown>> = gcPayments.map(p => ({
    order_id: order.id,
    kind: 'gift_card',
    amount_cents: p.amountCents,
    status: 'pending',
    gc_barcode: p.barcode,
    gc_balance_before_cents: p.balanceCents,
  }))
  if (cardCents > 0) {
    paymentRows.push({ order_id: order.id, kind: 'tilopay', amount_cents: cardCents, status: 'pending' })
  }
  if (paymentRows.length > 0) {
    const { error: payErr } = await supabase.from('order_payments').insert(paymentRows)
    if (payErr) {
      console.error('order_payments insert failed:', payErr)
      return NextResponse.json({ error: 'Error al crear el pedido' }, { status: 500 })
    }
  }

  const graciasUrl = `${SITE_URL}/${locale}/checkout/gracias?o=${order.order_number}&k=${signOrderNumber(order.order_number)}`

  // ---- Full gift-card cover: no gateway, run the pipeline right now ----
  if (cardCents <= 0) {
    const { data: claimed } = await supabase.from('orders')
      .update({ status: 'authorized', authorized_at: new Date().toISOString() })
      .eq('id', order.id).eq('status', 'totals_verified')
      .select('id')
    await supabase.from('order_payments')
      .update({ status: 'authorized' }).eq('order_id', order.id).eq('kind', 'gift_card')
    let outcome: Awaited<ReturnType<typeof runPaidOrderPipeline>>
    try {
      outcome = await runPaidOrderPipeline(order.id, request.nextUrl.origin)
    } catch (e) {
      // The run stopped on a read the database did not answer (it throws for
      // that). An error with nothing in it left the buyer on this page with
      // their bag, free to order again, while the first order went on.
      console.error(
        'Checkout: the run of', order.order_number, 'stopped',
        claimed?.length ? '(the cron runs it again):' : '(and the order was not taken as paid):',
        e instanceof Error ? e.message : e
      )
      // Taken as paid: the orders cron runs it again, and the thank-you page
      // says "we are confirming your payment, do not pay again" until then.
      if (claimed?.length) {
        return NextResponse.json({ paid: true, redirect: graciasUrl, orderNumber: order.order_number })
      }
      // Not taken: no run is coming for it, so the buyer is not told to wait.
      // Nothing was booked and no gift card was redeemed.
      return NextResponse.json({ error: 'No pudimos completar el pedido. Intenta de nuevo.' }, { status: 500 })
    }
    if (!outcome.ok && outcome.reason === 'not_paid') {
      // The claim above did not take (a database error): nothing was booked
      // and no gift card was redeemed, so the buyer is not told it is paid.
      console.error('Checkout: full gift-card cover was not claimed for', order.order_number)
      return NextResponse.json({ error: 'No pudimos completar el pedido. Intenta de nuevo.' }, { status: 500 })
    }
    if (!outcome.ok && outcome.reason === 'slot_lost') {
      return NextResponse.json(
        { error: 'Ese horario ya no está disponible. Elige otro horario.', timeUnavailable: true },
        { status: 409 }
      )
    }
    return NextResponse.json({ paid: true, redirect: graciasUrl, orderNumber: order.order_number })
  }

  // ---- Card portion: services authorize only (capture after booking); gift-card-only captures now ----
  try {
    const url = await createTilopayPayment({
      orderNumber: order.order_number,
      amountCents: cardCents,
      capture: hasServices ? 0 : 1, // gift-card-only: nothing to book, capture now
      redirectUrl: `${SITE_URL}/api/checkout/callback`,
      buyerName,
      buyerEmail,
      buyerPhone: buyerPhone ?? undefined,
      returnData: Buffer.from(order.id).toString('base64url'),
    })
    return NextResponse.json({ url, orderNumber: order.order_number })
  } catch (e) {
    console.error('Tilopay authorization creation failed:', e)
    // The buyer never reached Tilopay: mark the card row failed so the expiry
    // cron does not raise a reconciliation alarm for a charge that never happened.
    await Promise.all([
      supabase.from('orders')
        .update({ failure_code: 'auth_declined', failure_detail: 'processPayment failed' })
        .eq('id', order.id),
      supabase.from('order_payments')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('order_id', order.id).eq('kind', 'tilopay').eq('status', 'pending'),
    ])
    return NextResponse.json({ error: 'No pudimos iniciar el pago. Intenta de nuevo.' }, { status: 502 })
  }
}
