// Pure gift-card helpers for the unified bag (no I/O, no Supabase, no fetch).
//  - buildGiftCardLine: validates a bag gift-card input against a catalog row
//    and prices it (used by POST /api/checkout).
//  - buildTreatmentCardLine: validates a treatment card (no catalog row) and
//    prices its selection from the server's own lists (used by POST /api/checkout).
//  - giftCardChildRow: maps a paid order_items gift-card row + its parent
//    order into a gc_orders insert (used by the orders pipeline hand-off).
import { lineDelivery, resolveDelivery, type DeliveryMethod } from '@/lib/giftshop/delivery'
import { itbmsCentsFor } from '@/lib/giftshop/data'
import { cleanSenderName, cutCodePoints } from '@/lib/giftshop/senderName'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import {
  priceTreatmentCard, treatmentCardName, type TreatmentCardOptions, type TreatmentSelection,
} from '@/lib/giftshop/treatmentCard'

export interface BagGiftCardInput {
  /** Absent on a treatment card. */
  catalogItemId?: string
  /** A treatment card: what the buyer put on it, as the browser sent it (not trusted). */
  selection?: TreatmentSelection
  /** A treatment card: the total the bag showed, tax included. Paying stops if the server's differs. */
  expectedTotalCents?: number
  recipientName?: string
  recipientEmail?: string
  recipientPhone?: string
  /** undefined = legacy email rule in resolveDelivery */
  deliveryMethod?: DeliveryMethod
  /** A 'pickup' card: the spa (gift_card_serial_config id) chosen in the bag. Checked again here, never trusted. */
  pickupConfigId?: string
  message?: string
  /** "De parte de": the name the card says it is from. Dropped by the checkout until the database has its column. */
  fromName?: string
  /** YYYY-MM-DD */
  deliveryDate?: string
  designSlug?: string
}

export interface CatalogItemLite {
  id: string
  kind: 'monetary' | 'experience'
  name_es: string
  name_en: string
  amount_cents: number
  /** Seasonal price charged instead of amount_cents (face value). null/undefined = no sale. */
  sale_amount_cents?: number | null
  treatment_names?: string[] | null
  default_design_slug?: string | null
  is_active: boolean
}

export interface GiftCardLine {
  /** null on a treatment card, which has no catalogue item. */
  catalogItemId: string | null
  kind: 'monetary' | 'experience' | 'treatments'
  nameEs: string
  nameEn: string
  /** tax-inclusive */
  unitPriceCents: number
  /** What the card is worth (catalogue amount_cents); differs from the price on a sale. */
  faceValueCents: number
  /** Rounded % off face value, null when not on sale. */
  discountPercent: number | null
  taxRateCode: '00' | '01'
  taxCents: number
  recipientName: string
  recipientEmail: string | null
  recipientPhone: string | null
  deliveryMethod: DeliveryMethod
  deliveryEmail: boolean
  deliveryWhatsapp: boolean
  /** The spa where a 'pickup' card is collected; null for every other card. */
  pickupConfigId: string | null
  message: string | null
  /** The cleaned "De parte de" name; null when none was given. */
  fromName: string | null
  deliveryDate: string | null
  designSlug: string
  treatmentNames: string[] | null
  /** The promotion a treatment card holds (its id and Spanish title); null otherwise. */
  promotionId: string | null
  promotionName: string | null
}

export type GiftCardLineResult = { ok: true; line: GiftCardLine } | { ok: false; error: string }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** YYYY-MM-DD that is a real calendar day (rejects 2026-13-45 and 2026-02-31, which would roll over). */
function isCalendarDate(d: string): boolean {
  if (!DATE_RE.test(d)) return false
  const t = new Date(`${d}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
}

function trimmed(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

export const TREATMENT_CARD_UNAVAILABLE = 'Un tratamiento de tu regalo ya no está disponible. Vuelve a armarlo.'
export const TREATMENT_CARD_PRICE_CHANGED = 'Los precios cambiaron desde que armaste este regalo. Quítalo de tu bolsa y vuelve a armarlo.'
export const TREATMENT_CARD_INVALID = 'Este regalo no es válido. Vuelve a armarlo.'
/** The answer to a card that asks for WhatsApp while the shop's switch is off: the same for every kind of card. */
export const WHATSAPP_NOT_AVAILABLE = 'La entrega por WhatsApp no está disponible todavía.'

type Recipient = Pick<GiftCardLine,
  'recipientName' | 'recipientEmail' | 'recipientPhone' | 'deliveryMethod' | 'deliveryEmail' | 'deliveryWhatsapp' | 'pickupConfigId' | 'message' | 'fromName' | 'deliveryDate'>

/**
 * Who receives a gift card, how and when: the same rules for every kind of
 * card, in one place so the builders cannot drift apart. `whatsappRefusal` is
 * the answer when the card would go by WhatsApp and must not (null = allowed).
 * `pickupBranches` are the spas that offer pick-up today (read by the caller);
 * none means a pick-up card is refused.
 */
function checkRecipient(
  input: BagGiftCardInput,
  opts: { whatsappRefusal: string | null; todayIso: string; pickupBranches?: readonly string[] }
): { ok: true; recipient: Recipient } | { ok: false; error: string } {
  const recipientName = trimmed(input.recipientName)
  if (recipientName.length < 1 || recipientName.length > 120) {
    return { ok: false, error: 'Indica el nombre de quien recibe' }
  }

  const delivery = resolveDelivery({
    deliveryMethod: input.deliveryMethod,
    recipientEmail: input.recipientEmail,
    recipientPhone: input.recipientPhone,
    pickupConfigId: input.pickupConfigId,
  }, { pickupBranches: opts.pickupBranches ?? [] })
  if (!delivery.ok) return { ok: false, error: delivery.error }

  if (delivery.method === 'whatsapp' && opts.whatsappRefusal) {
    return { ok: false, error: opts.whatsappRefusal }
  }

  // Truncate (like legacy /api/checkout) rather than drop: the buyer has paid for this text.
  const message = cutCodePoints(trimmed(input.message), 300)
  const fromName = cleanSenderName(input.fromName)

  // Date rules apply only when the channel can schedule; otherwise it is dropped silently.
  let deliveryDate: string | null = null
  if (delivery.allowSchedule && input.deliveryDate !== undefined && input.deliveryDate !== null && input.deliveryDate !== '') {
    if (typeof input.deliveryDate !== 'string' || !isCalendarDate(input.deliveryDate)) {
      return { ok: false, error: 'Fecha de envío inválida' }
    }
    if (input.deliveryDate < opts.todayIso) {
      return { ok: false, error: 'La fecha de envío debe ser hoy o después' }
    }
    deliveryDate = input.deliveryDate
  }

  return {
    ok: true,
    recipient: {
      recipientName,
      recipientEmail: delivery.recipientEmail,
      recipientPhone: delivery.recipientPhone,
      deliveryMethod: delivery.method,
      deliveryEmail: delivery.deliveryEmail,
      deliveryWhatsapp: delivery.deliveryWhatsapp,
      pickupConfigId: delivery.pickupConfigId,
      message: message || null,
      fromName,
      deliveryDate,
    },
  }
}

export function buildGiftCardLine(
  input: BagGiftCardInput,
  item: CatalogItemLite | undefined,
  opts: { whatsappEnabled: boolean; todayIso: string /* YYYY-MM-DD, Panama */; pickupBranches?: readonly string[] }
): GiftCardLineResult {
  if (!item || !item.is_active) return { ok: false, error: 'Gift card no disponible' }

  const checked = checkRecipient(input, {
    whatsappRefusal: opts.whatsappEnabled ? null : WHATSAPP_NOT_AVAILABLE,
    todayIso: opts.todayIso,
    pickupBranches: opts.pickupBranches,
  })
  if (!checked.ok) return checked

  // A sale price applies to monetary cards only (experiences are always full price).
  const saleCents = item.kind === 'experience' ? null : (item.sale_amount_cents ?? null)
  const priceCents = saleCents ?? item.amount_cents
  const itbmsCents = itbmsCentsFor({ kind: item.kind, amount_cents: priceCents })

  return {
    ok: true,
    line: {
      catalogItemId: item.id,
      kind: item.kind,
      nameEs: item.name_es,
      nameEn: item.name_en,
      unitPriceCents: priceCents + itbmsCents,
      faceValueCents: item.kind === 'experience' ? priceCents + itbmsCents : item.amount_cents,
      discountPercent: saleCents && Math.round(100 * (1 - saleCents / item.amount_cents)) >= 1
        ? Math.round(100 * (1 - saleCents / item.amount_cents))
        : null,
      taxRateCode: item.kind === 'experience' ? '01' : '00',
      taxCents: itbmsCents,
      ...checked.recipient,
      designSlug: input.designSlug || item.default_design_slug || 'general',
      treatmentNames: item.treatment_names ?? null,
      promotionId: null,
      promotionName: null,
    },
  }
}

/** True when the browser sent something shaped like a selection; priceTreatmentCard assumes one. */
function isSelectionShape(v: unknown): v is TreatmentSelection {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const { treatments, promotionId } = v as Record<string, unknown>
  if (!Array.isArray(treatments)) return false
  for (const t of treatments) {
    if (typeof t !== 'object' || t === null) return false
    const { id, qty } = t as Record<string, unknown>
    if (typeof id !== 'number' || typeof qty !== 'number') return false
  }
  return promotionId === undefined || promotionId === null || typeof promotionId === 'string'
}

/**
 * A gift card made of treatments: priced again from the server's own lists
 * (`options`, read today), and refused unless that total is exactly the one
 * the bag showed, so the buyer is never charged a figure they did not see.
 * The card is worth exactly what is paid.
 */
export function buildTreatmentCardLine(
  input: BagGiftCardInput,
  options: TreatmentCardOptions,
  opts: { whatsappEnabled: boolean; todayIso: string /* YYYY-MM-DD, Panama */; pickupBranches?: readonly string[] }
): GiftCardLineResult {
  if (!isSelectionShape(input.selection)) return { ok: false, error: TREATMENT_CARD_INVALID }

  // WhatsApp follows the shop's switch, as for every other card (the message states no amount).
  const checked = checkRecipient(input, {
    whatsappRefusal: opts.whatsappEnabled ? null : WHATSAPP_NOT_AVAILABLE, todayIso: opts.todayIso, pickupBranches: opts.pickupBranches,
  })
  if (!checked.ok) return checked

  const priced = priceTreatmentCard(input.selection, options)
  if (!priced.ok) {
    return { ok: false, error: priced.error === 'unavailable' ? TREATMENT_CARD_UNAVAILABLE : TREATMENT_CARD_INVALID }
  }
  const price = priced.price
  if (input.expectedTotalCents !== price.totalCents) return { ok: false, error: TREATMENT_CARD_PRICE_CHANGED }

  return {
    ok: true,
    line: {
      catalogItemId: null,
      kind: 'treatments',
      nameEs: treatmentCardName(price, 'es'),
      nameEn: treatmentCardName(price, 'en'),
      unitPriceCents: price.totalCents,
      faceValueCents: price.totalCents,
      discountPercent: null,
      taxRateCode: '01',
      taxCents: price.itbmsCents,
      ...checked.recipient,
      designSlug: input.designSlug || 'general',
      treatmentNames: price.names,
      promotionId: price.promotionId,
      promotionName: price.promotionName,
    },
  }
}

/** Optional order_items columns for a gift-card line. Omitted when unset: the columns come from hand-run migrations. */
export function giftCardItemExtras(l: {
  gcDeliveryMethod?: string
  gcRecipientPhone?: string
  gcDesignSlug?: string
  gcFaceValueCents?: number
  gcTreatmentNames?: string[]
  gcPromotionId?: string
  gcPromotionName?: string
  gcPickupConfigId?: string
  gcFromName?: string
}): Record<string, unknown> {
  const extras: Record<string, unknown> = {}
  if (l.gcDeliveryMethod) extras.gc_delivery_method = l.gcDeliveryMethod
  if (l.gcRecipientPhone) extras.gc_recipient_phone = l.gcRecipientPhone
  if (l.gcDesignSlug) extras.gc_design_slug = l.gcDesignSlug
  if (typeof l.gcFaceValueCents === 'number') extras.gc_face_value_cents = l.gcFaceValueCents
  // Only a treatment card sets these, and only once its setting is filled in.
  if (l.gcTreatmentNames && l.gcTreatmentNames.length > 0) extras.gc_treatment_names = l.gcTreatmentNames
  if (l.gcPromotionId) extras.gc_promotion_id = l.gcPromotionId
  if (l.gcPromotionName) extras.gc_promotion_name = l.gcPromotionName
  // Only a pick-up card names its spa: until the pick-up migration is run, every other card inserts what it always did.
  if (l.gcPickupConfigId) extras.gc_pickup_config_id = l.gcPickupConfigId
  // Only a card with a sender name writes it: the column comes from a hand-run migration, and the checkout drops the name until it exists.
  if (l.gcFromName) extras.gc_from_name = l.gcFromName
  return extras
}

/** True when the order holds no service: its Tilopay charge is captured at once (capture:1). Unknown/loading state must be treated as NOT immediate by callers. */
export function isImmediateCapture(items: Array<{ item_type: string }>): boolean {
  return !items.some(i => i.item_type === 'service')
}

/** Row for gc_orders, built from an order_items row + its parent order (used by handoffGiftCardItems). */
/**
 * A gc_orders row created from a bag order: `<MO-number>-G<n>`. Its buyer
 * receipt is the parent order's (one receipt per purchase), never its own.
 * Standalone shop orders are `GC<yymmdd>-<hex>` and do not match.
 */
export function isBagChildOrderNumber(orderNumber: string | null | undefined): boolean {
  return /^MO-[0-9A-Z]+-G\d+$/i.test(orderNumber ?? '')
}

/** The parent order number of a bag child, or null. */
export function parentOrderNumber(childOrderNumber: string | null | undefined): string | null {
  const m = (childOrderNumber ?? '').match(/^(MO-[0-9A-Z]+)-G\d+$/i)
  return m ? m[1] : null
}

export function giftCardChildRow(args: {
  orderNumber: string
  index: number
  order: {
    buyer_name: string | null
    buyer_email: string
    buyer_phone: string | null
    locale: string | null
    location_id: number | null
    hasServices: boolean
  }
  item: {
    /** null on a treatment card, which has no catalogue item. */
    gc_catalog_item_id: string | null
    name_es: string
    total_cents: number
    tax_cents: number
    gc_recipient_name: string | null
    gc_recipient_email: string | null
    gc_recipient_phone: string | null
    gc_delivery_method: string | null
    gc_message: string | null
    gc_delivery_date: string | null
    gc_design_slug: string | null
    gc_face_value_cents?: number | null
    // Set only on a treatment card (migration 20261203_treatment_gift_cards).
    gc_treatment_names?: string[] | null
    gc_promotion_id?: string | null
    gc_promotion_name?: string | null
    // Set only on a pick-up card (migration of the pick-up feature).
    gc_pickup_config_id?: string | null
    // The "De parte de" name (migration 20261208_gc_from_name); absent before it.
    gc_from_name?: string | null
  }
  catalog: { kind: 'monetary' | 'experience' } | undefined
  payment: { tilopay_tpt: string | null; tilopay_method: string | null }
  nowIso: string
}): Record<string, unknown> {
  const { orderNumber, index, order, item, catalog, payment, nowIso } = args
  // A treatment card: no catalogue item, and the treatments the buyer chose.
  const isTreatmentCard = !item.gc_catalog_item_id && !!item.gc_treatment_names?.length
  const row: Record<string, unknown> = {
    order_number: `${orderNumber}-G${index + 1}`,
    status: 'paid',
    paid_at: nowIso,
    catalog_item_id: item.gc_catalog_item_id,
    item_kind: isTreatmentCard ? 'treatments' : (catalog?.kind ?? 'monetary'),
    item_name: item.name_es,
    base_amount_cents: item.total_cents - item.tax_cents,
    itbms_cents: item.tax_cents,
    total_cents: item.total_cents,
    currency: 'USD',
    buyer_name: order.buyer_name,
    buyer_email: order.buyer_email,
    buyer_phone: order.buyer_phone,
    recipient_name: item.gc_recipient_name ?? order.buyer_name ?? order.buyer_email,
    recipient_email: item.gc_recipient_email,
    recipient_phone: item.gc_recipient_phone,
    gift_message: item.gc_message,
    ...lineDelivery(item),
    design_slug: item.gc_design_slug,
    locale: order.locale ?? 'es',
    mindbody_location_id: order.hasServices ? order.location_id : null,
    tilopay_tpt: payment.tilopay_tpt,
    tilopay_method: payment.tilopay_method,
  }
  // No gift_treatment_names here: that column lives on gift_cards, not gc_orders
  // (fulfillOrder derives it from item_name for experiences). Writing it made
  // PostgREST reject every child insert.
  // Omit when unset: inserting a column that doesn't exist yet (migration pending) would be rejected.
  if (typeof item.gc_face_value_cents === 'number') row.face_value_cents = item.gc_face_value_cents
  // Only a treatment card writes these: until its migration is run, a card from
  // the catalogue (every card sold today) must insert exactly what it always did.
  if (isTreatmentCard) {
    row.treatment_names = item.gc_treatment_names
    if (item.gc_promotion_id) row.promotion_id = item.gc_promotion_id
    if (item.gc_promotion_name) row.promotion_name = item.gc_promotion_name
  }
  // Only a pick-up card names its spa, for the same reason: the column comes from a hand-run migration.
  if (item.gc_delivery_method === 'pickup' && item.gc_pickup_config_id) row.pickup_config_id = item.gc_pickup_config_id
  // Only a card with a sender name writes it, for the same reason.
  if (item.gc_from_name) row.from_name = item.gc_from_name
  return row
}

export interface AdminCardSummary {
  id: string
  order_number: string
  status: string
  mindbody_error: string | null
  treatments: string | null
  promotion_name: string | null
}

/**
 * What the admin order list shows of a card's own row (gc_orders), whatever
 * other columns the row carries. The list reads the whole row, so a column
 * whose migration is still to be run is simply absent here.
 */
export function adminCardSummary(row: {
  id: string
  order_number: string
  status: string
  mindbody_error?: string | null
  treatment_names?: string[] | null
  promotion_name?: string | null
}): AdminCardSummary {
  return {
    id: row.id,
    order_number: row.order_number,
    status: row.status,
    mindbody_error: row.mindbody_error ?? null,
    treatments: row.treatment_names?.length ? formatTreatmentNames(row.treatment_names) : null,
    promotion_name: row.promotion_name ?? null,
  }
}
