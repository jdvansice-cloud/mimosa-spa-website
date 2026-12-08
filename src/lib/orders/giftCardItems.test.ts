import { describe, it, expect } from 'vitest'
import {
  buildGiftCardLine, buildTreatmentCardLine, giftCardChildRow, isBagChildOrderNumber, parentOrderNumber, giftCardItemExtras, isImmediateCapture, adminCardSummary,
  TREATMENT_CARD_INVALID, TREATMENT_CARD_PRICE_CHANGED, TREATMENT_CARD_UNAVAILABLE, WHATSAPP_NOT_AVAILABLE, type BagGiftCardInput,
} from './giftCardItems'
import type { TreatmentCardOptions, TreatmentSelection } from '@/lib/giftshop/treatmentCard'

const item = { id: 'i1', kind: 'monetary' as const, name_es: 'Gift Card $50', name_en: 'Gift Card $50', amount_cents: 5000, is_active: true, default_design_slug: 'general' }
const exp = { ...item, id: 'i2', kind: 'experience' as const, amount_cents: 10000, treatment_names: ['Mimosa Relax'] }
const opts = { whatsappEnabled: false, todayIso: '2026-11-02' }

describe('buildGiftCardLine', () => {
  it('builds an email-delivery monetary line', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i1', recipientName: ' María ', recipientEmail: 'maria@example.com', deliveryMethod: 'email', message: 'Feliz cumple' }, item, opts)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.line).toMatchObject({ kind: 'monetary', unitPriceCents: 5000, taxCents: 0, taxRateCode: '00', recipientName: 'María', recipientEmail: 'maria@example.com', deliveryMethod: 'email', deliveryEmail: true, deliveryWhatsapp: false, designSlug: 'general', deliveryDate: null })
    }
  })
  it('experience cards carry 7% and treatment names', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i2', recipientName: 'Ana', deliveryMethod: 'self' }, exp, opts)
    expect(r.ok && r.line.taxRateCode).toBe('01')
    expect(r.ok && r.line.taxCents).toBe(700)
    expect(r.ok && r.line.unitPriceCents).toBe(10700)
    expect(r.ok && r.line.treatmentNames).toEqual(['Mimosa Relax'])
  })
  it('rejects unknown/inactive items and missing recipient name', () => {
    expect(buildGiftCardLine({ catalogItemId: 'x' }, undefined, opts)).toEqual({ ok: false, error: 'Gift card no disponible' })
    expect(buildGiftCardLine({ catalogItemId: 'i1' }, { ...item, is_active: false }, opts)).toEqual({ ok: false, error: 'Gift card no disponible' })
    expect(buildGiftCardLine({ catalogItemId: 'i1', recipientEmail: 'a@b.co', deliveryMethod: 'email' }, item, opts)).toEqual({ ok: false, error: 'Indica el nombre de quien recibe' })
  })
  it('passes resolveDelivery errors through and blocks whatsapp while disabled', () => {
    expect(buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'email' }, item, opts)).toEqual({ ok: false, error: 'Indica el correo de quien recibe' })
    expect(buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'whatsapp', recipientPhone: '+507 6612-3456' }, item, opts)).toEqual({ ok: false, error: 'La entrega por WhatsApp no está disponible todavía.' })
    const ok = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'whatsapp', recipientPhone: '+507 6612-3456' }, item, { ...opts, whatsappEnabled: true })
    expect(ok.ok && ok.line.deliveryWhatsapp).toBe(true)
    expect(ok.ok && ok.line.recipientPhone).toBe('50766123456')
  })
  it('drops past and self-delivery dates, keeps future email dates', () => {
    const past = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', recipientEmail: 'a@b.co', deliveryMethod: 'email', deliveryDate: '2026-11-01' }, item, opts)
    expect(past).toEqual({ ok: false, error: 'La fecha de envío debe ser hoy o después' })
    const self = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'self', deliveryDate: '2026-12-01' }, item, opts)
    expect(self.ok && self.line.deliveryDate).toBeNull()
    const fut = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', recipientEmail: 'a@b.co', deliveryMethod: 'email', deliveryDate: '2026-12-01' }, item, opts)
    expect(fut.ok && fut.line.deliveryDate).toBe('2026-12-01')
  })
  it('enforces trim limits and the design slug fallback chain', () => {
    const base = { catalogItemId: 'i1', deliveryMethod: 'self' as const }
    expect(buildGiftCardLine({ ...base, recipientName: 'x'.repeat(121) }, item, opts)).toEqual({ ok: false, error: 'Indica el nombre de quien recibe' })
    expect(buildGiftCardLine({ ...base, recipientName: '   ' }, item, opts)).toEqual({ ok: false, error: 'Indica el nombre de quien recibe' })
    const long = buildGiftCardLine({ ...base, recipientName: 'A', message: 'm'.repeat(301) }, item, opts)
    expect(long.ok && long.line.message).toBe('m'.repeat(300))
    const blank = buildGiftCardLine({ ...base, recipientName: 'A', message: '   ' }, item, opts)
    expect(blank.ok && blank.line.message).toBeNull()
    const edge = buildGiftCardLine({ ...base, recipientName: 'A', message: `  ${'m'.repeat(300)}  ` }, item, opts)
    expect(edge.ok && edge.line.message).toBe('m'.repeat(300))
    const picked = buildGiftCardLine({ ...base, recipientName: 'A', designSlug: 'navidad' }, { ...item, default_design_slug: 'cumple' }, opts)
    expect(picked.ok && picked.line.designSlug).toBe('navidad')
    const dflt = buildGiftCardLine({ ...base, recipientName: 'A' }, { ...item, default_design_slug: 'cumple' }, opts)
    expect(dflt.ok && dflt.line.designSlug).toBe('cumple')
    const none = buildGiftCardLine({ ...base, recipientName: 'A' }, { ...item, default_design_slug: null }, opts)
    expect(none.ok && none.line.designSlug).toBe('general')
  })
  it('accepts today as a delivery date and rejects malformed dates', () => {
    const today = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', recipientEmail: 'a@b.co', deliveryMethod: 'email', deliveryDate: '2026-11-02' }, item, opts)
    expect(today.ok && today.line.deliveryDate).toBe('2026-11-02')
    const bad = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', recipientEmail: 'a@b.co', deliveryMethod: 'email', deliveryDate: '02/12/2026' }, item, opts)
    expect(bad).toEqual({ ok: false, error: 'Fecha de envío inválida' })
  })
  it('rejects calendar-invalid dates (rollover and out-of-range) on schedulable channels', () => {
    const email = (deliveryDate: string) => buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', recipientEmail: 'a@b.co', deliveryMethod: 'email', deliveryDate }, item, opts)
    expect(email('2026-02-31')).toEqual({ ok: false, error: 'Fecha de envío inválida' })
    expect(email('2026-13-45')).toEqual({ ok: false, error: 'Fecha de envío inválida' })
    expect(email('2026-12-32')).toEqual({ ok: false, error: 'Fecha de envío inválida' })
    expect(email('2027-02-29')).toEqual({ ok: false, error: 'Fecha de envío inválida' })
    const leap = email('2028-02-29')
    expect(leap.ok && leap.line.deliveryDate).toBe('2028-02-29')
    // whatsapp is schedulable too
    const wa = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'whatsapp', recipientPhone: '50766123456', deliveryDate: '2026-02-31' }, item, { ...opts, whatsappEnabled: true })
    expect(wa).toEqual({ ok: false, error: 'Fecha de envío inválida' })
  })
  it('self delivery drops any date silently, even a past or malformed one', () => {
    const self = (deliveryDate: string) => buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'self', deliveryDate }, item, opts)
    const past = self('2026-11-01')
    expect(past.ok && past.line.deliveryDate).toBeNull()
    const malformed = self('not-a-date')
    expect(malformed.ok && malformed.line.deliveryDate).toBeNull()
    const impossible = self('2026-13-45')
    expect(impossible.ok && impossible.line.deliveryDate).toBeNull()
  })
})

describe('giftCardChildRow', () => {
  const base = {
    orderNumber: 'MO-001234', index: 0,
    order: { buyer_name: 'Juan', buyer_email: 'juan@x.co', buyer_phone: '50761111111', locale: 'es', location_id: 2, hasServices: false },
    item: { gc_catalog_item_id: 'i1', name_es: 'Gift Card $50', total_cents: 5000, tax_cents: 0, gc_recipient_name: 'María', gc_recipient_email: null, gc_recipient_phone: '50760000000', gc_delivery_method: 'whatsapp', gc_message: 'Hola', gc_delivery_date: '2026-12-01', gc_design_slug: 'navidad' },
    catalog: { kind: 'monetary' as const }, payment: { tilopay_tpt: 'TPT1', tilopay_method: 'card|crd|visa' }, nowIso: '2026-11-02T15:00:00.000Z',
  }
  it('maps a whatsapp card', () => {
    expect(giftCardChildRow(base)).toMatchObject({ order_number: 'MO-001234-G1', status: 'paid', item_kind: 'monetary', base_amount_cents: 5000, itbms_cents: 0, recipient_phone: '50760000000', delivery_email: false, delivery_whatsapp: true, scheduled_send_at: '2026-12-01T14:00:00.000Z', design_slug: 'navidad', mindbody_location_id: null, tilopay_tpt: 'TPT1' })
  })
  it('defaults: email when an email exists, self otherwise; experience kind + names; location with services', () => {
    const e = giftCardChildRow({ ...base, item: { ...base.item, gc_recipient_email: 'm@x.co', gc_recipient_phone: null, gc_delivery_method: null }, catalog: { kind: 'experience' }, order: { ...base.order, hasServices: true } })
    expect(e).toMatchObject({ delivery_email: true, delivery_whatsapp: false, item_kind: 'experience', mindbody_location_id: 2 })
    const s = giftCardChildRow({ ...base, item: { ...base.item, gc_recipient_email: null, gc_recipient_phone: null, gc_delivery_method: null } })
    expect(s).toMatchObject({ delivery_email: false, delivery_whatsapp: false, recipient_name: 'María' })
  })
  it('only writes columns that exist on gc_orders (PostgREST rejects the whole insert otherwise)', () => {
    // Columns from supabase/migrations: 20260818_gc_shop, 20260901_bonus_referral,
    // 20260902_gc_payment_method, 20260913_gc_order_location, 20261104_gc_sale_price,
    // 20261201_gc_receipt_sent, 20261203_treatment_gift_cards.
    const GC_ORDERS_COLUMNS = new Set([
      'id', 'order_number', 'status', 'catalog_item_id', 'item_kind', 'item_name', 'base_amount_cents',
      'itbms_cents', 'total_cents', 'currency', 'buyer_name', 'buyer_email', 'buyer_phone', 'buyer_country',
      'recipient_name', 'recipient_email', 'recipient_phone', 'gift_message', 'delivery_email',
      'delivery_whatsapp', 'scheduled_send_at', 'email_sent_at', 'whatsapp_sent_at', 'whatsapp_error',
      'design_slug', 'locale', 'tilopay_tpt', 'tilopay_auth', 'tilopay_response_code', 'tilopay_description',
      'paid_at', 'callback_raw', 'gift_card_id', 'fulfilled_at', 'fulfillment_error', 'mindbody_status',
      'mindbody_error', 'mindbody_attempts', 'mindbody_registered_at', 'refunded_at', 'refund_amount_cents',
      'refunded_by', 'created_at', 'updated_at', 'referral_code_id', 'bonus_card_id', 'tilopay_method',
      'mindbody_tender', 'mindbody_location_id', 'face_value_cents', 'receipt_sent_at',
      'treatment_names', 'promotion_id', 'promotion_name',
    ])
    const rows = [
      giftCardChildRow(base),
      giftCardChildRow({ ...base, catalog: { kind: 'experience' }, item: { ...base.item, gc_face_value_cents: 10000 }, order: { ...base.order, hasServices: true } }),
      giftCardChildRow({ ...base, item: { ...base.item, gc_catalog_item_id: null, name_es: 'Promo Navidad',
        gc_treatment_names: ['Masaje Relajante'], gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad' }, catalog: undefined }),
    ]
    for (const row of rows) {
      const unknown = Object.keys(row).filter(k => !GC_ORDERS_COLUMNS.has(k))
      expect(unknown).toEqual([])
    }
  })
  it('turns a treatment line into a card order that carries its treatments', () => {
    const row = giftCardChildRow({ ...base, item: { ...base.item, gc_catalog_item_id: null, name_es: 'Gift Card de tratamientos',
      total_cents: 23005, tax_cents: 1505, gc_face_value_cents: 23005,
      gc_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] }, catalog: undefined })
    expect(row).toMatchObject({ item_kind: 'treatments', catalog_item_id: null, item_name: 'Gift Card de tratamientos',
      base_amount_cents: 21500, itbms_cents: 1505, total_cents: 23005,
      treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] })
    expect(row).not.toHaveProperty('promotion_id')
  })
  it('keeps the promotion of a promotion card', () => {
    const row = giftCardChildRow({ ...base, item: { ...base.item, gc_catalog_item_id: null, name_es: 'Promo Navidad',
      gc_treatment_names: ['Masaje Relajante'], gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad' }, catalog: undefined })
    expect(row).toMatchObject({ item_kind: 'treatments', promotion_id: 'p1', promotion_name: 'Promo Navidad' })
  })
  it('writes none of the new columns for a card from the catalogue', () => {
    const row = giftCardChildRow(base)
    for (const k of ['treatment_names', 'promotion_id', 'promotion_name']) expect(row).not.toHaveProperty(k)
  })
})

describe('discounted gift cards', () => {
  const sale = { ...item, id: 'i3', amount_cents: 10000, sale_amount_cents: 8000 }
  const saleExp = { ...exp, id: 'i4', amount_cents: 10000, sale_amount_cents: 8000 }
  const base = {
    orderNumber: 'MO-001234', index: 0,
    order: { buyer_name: 'Juan', buyer_email: 'juan@x.co', buyer_phone: '50761111111', locale: 'es', location_id: 2, hasServices: false },
    item: { gc_catalog_item_id: 'i1', name_es: 'Gift Card $50', total_cents: 5000, tax_cents: 0, gc_recipient_name: 'María', gc_recipient_email: null, gc_recipient_phone: '50760000000', gc_delivery_method: 'whatsapp', gc_message: 'Hola', gc_delivery_date: '2026-12-01', gc_design_slug: 'navidad' },
    catalog: { kind: 'monetary' as const }, payment: { tilopay_tpt: 'TPT1', tilopay_method: 'card|crd|visa' }, nowIso: '2026-11-02T15:00:00.000Z',
  }
  it('charges the sale price and keeps the face value', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i3', recipientName: 'A', deliveryMethod: 'self' }, sale, opts)
    expect(r.ok && r.line).toMatchObject({ unitPriceCents: 8000, taxCents: 0, faceValueCents: 10000, discountPercent: 20 })
  })
  it('ignores the sale price for experiences', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i4', recipientName: 'A', deliveryMethod: 'self' }, saleExp, opts)
    expect(r.ok && r.line).toMatchObject({ unitPriceCents: 10700, taxCents: 700, faceValueCents: 10700, taxRateCode: '01', discountPercent: null })
  })
  it('full-price experience keeps its tax-inclusive face value', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i2', recipientName: 'A', deliveryMethod: 'self' }, exp, opts)
    expect(r.ok && r.line).toMatchObject({ unitPriceCents: 10700, faceValueCents: 10700 })
  })
  it('no sale price → no discount, face value equals the price', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', deliveryMethod: 'self' }, item, opts)
    expect(r.ok && r.line).toMatchObject({ unitPriceCents: 5000, faceValueCents: 5000, discountPercent: null })
  })
  it('child row carries the face value', () => {
    const row = giftCardChildRow({ ...base, item: { ...base.item, total_cents: 8000, gc_face_value_cents: 10000 } })
    expect(row).toMatchObject({ total_cents: 8000, base_amount_cents: 8000, face_value_cents: 10000 })
    const plain = giftCardChildRow({ ...base, item: { ...base.item, gc_face_value_cents: 5000 } })
    expect(plain).toMatchObject({ face_value_cents: 5000, total_cents: 5000 })
    const legacy = giftCardChildRow({ ...base, item: { ...base.item, gc_face_value_cents: null } })
    expect(legacy).not.toHaveProperty('face_value_cents')
  })
  it('item extras include only set columns', () => {
    expect(giftCardItemExtras({})).toEqual({})
    expect(giftCardItemExtras({ gcDeliveryMethod: 'email', gcDesignSlug: 'general' })).toEqual({ gc_delivery_method: 'email', gc_design_slug: 'general' })
    expect(giftCardItemExtras({ gcRecipientPhone: '5072', gcFaceValueCents: 10000 })).toEqual({ gc_recipient_phone: '5072', gc_face_value_cents: 10000 })
    expect(giftCardItemExtras({ gcFaceValueCents: 5000 })).toEqual({ gc_face_value_cents: 5000 })
  })
})

describe('isImmediateCapture', () => {
  it('is true for gift-card-only and empty item lists', () => {
    expect(isImmediateCapture([{ item_type: 'gift_card' }, { item_type: 'gift_card' }])).toBe(true)
    expect(isImmediateCapture([])).toBe(true)
  })
  it('is false when any service is present', () => {
    expect(isImmediateCapture([{ item_type: 'gift_card' }, { item_type: 'service' }])).toBe(false)
  })
})

describe('bag child order numbers', () => {
  it('recognises children of a bag order and nothing else', () => {
    expect(isBagChildOrderNumber('MO-0003F8-G1')).toBe(true)
    expect(isBagChildOrderNumber('MO-0003F8-G12')).toBe(true)
    expect(isBagChildOrderNumber('MO-0003F8')).toBe(false)
    expect(isBagChildOrderNumber('GC261201-A1B2C3')).toBe(false)
    expect(isBagChildOrderNumber('')).toBe(false)
    expect(isBagChildOrderNumber(null)).toBe(false)
  })
  it('derives the parent number', () => {
    expect(parentOrderNumber('MO-0003F8-G2')).toBe('MO-0003F8')
    expect(parentOrderNumber('GC261201-A1B2C3')).toBeNull()
  })
})

// The same lists as the pricing tests in treatmentCard.test.ts.
const options: TreatmentCardOptions = {
  treatments: [
    { id: 101, name: 'Masaje Relajante', priceCents: 7500, durationMinutes: 60, group: 'body' },
    { id: 102, name: 'Masaje Piedras', priceCents: 3333, durationMinutes: 60, group: 'body' },
    { id: 103, name: 'Masaje Deportivo', priceCents: 8000, durationMinutes: 60, group: 'body' },
    { id: 201, name: 'Facial Hidratante', priceCents: 6500, durationMinutes: 60, group: 'facial' },
    { id: 301, name: 'Aromaterapia', priceCents: 1000, durationMinutes: null, group: 'addon' },
  ],
  promotions: [{ id: 'p1', titleEs: 'Promo Navidad', titleEn: null, services: ['Masaje Relajante', 'Masaje Relajante'], priceCents: 9900 }],
}

describe('buildTreatmentCardLine', () => {
  const input = (o: Partial<BagGiftCardInput> = {}): BagGiftCardInput => ({
    selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
    recipientName: 'Ana', recipientEmail: 'ana@example.com', deliveryMethod: 'email', ...o })
  const build = (o: Partial<BagGiftCardInput> = {}, opts: { whatsappEnabled?: boolean } = {}) =>
    buildTreatmentCardLine(input(o), options, { whatsappEnabled: false, todayIso: '2026-12-03', ...opts })

  it('prices a treatment card from the server list, tax included', () => {
    expect(build()).toMatchObject({ ok: true, line: {
      catalogItemId: null, kind: 'treatments', nameEs: 'Certificado de Regalo', nameEn: 'Gift Certificate',
      unitPriceCents: 23005, faceValueCents: 23005, discountPercent: null, taxRateCode: '01', taxCents: 1505,
      treatmentNames: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'], promotionId: null, promotionName: null,
      recipientName: 'Ana', recipientEmail: 'ana@example.com', deliveryMethod: 'email', deliveryWhatsapp: false, designSlug: 'general' } })
  })
  it('names a card that is one promotion after it and keeps the promotion', () => {
    expect(build({ selection: { treatments: [], promotionId: 'p1' }, expectedTotalCents: 10593 })).toMatchObject({ ok: true, line: {
      nameEs: 'Promo Navidad', unitPriceCents: 10593, taxCents: 693, promotionId: 'p1', promotionName: 'Promo Navidad' } })
  })
  it('stops when the total is not the one the bag showed', () => {
    expect(build({ expectedTotalCents: 23000 })).toEqual({ ok: false, error: TREATMENT_CARD_PRICE_CHANGED })
    expect(build({ expectedTotalCents: undefined })).toEqual({ ok: false, error: TREATMENT_CARD_PRICE_CHANGED })
  })
  it('stops when a treatment or the promotion is no longer offered', () => {
    expect(build({ selection: { treatments: [{ id: 999, qty: 1 }] } })).toEqual({ ok: false, error: TREATMENT_CARD_UNAVAILABLE })
    expect(build({ selection: { treatments: [], promotionId: 'ended' } })).toEqual({ ok: false, error: TREATMENT_CARD_UNAVAILABLE })
  })
  it('refuses a selection that breaks the rules', () => {
    expect(build({ selection: { treatments: [{ id: 301, qty: 1 }] } })).toEqual({ ok: false, error: TREATMENT_CARD_INVALID })
    expect(build({ selection: { treatments: [{ id: 101, qty: 11 }] } })).toEqual({ ok: false, error: TREATMENT_CARD_INVALID })
  })
  it('follows the WhatsApp switch like every other card', () => {
    const wa = { deliveryMethod: 'whatsapp' as const, recipientEmail: undefined, recipientPhone: '507 6612-3456' }
    expect(WHATSAPP_NOT_AVAILABLE).toBe('La entrega por WhatsApp no está disponible todavía.')
    expect(build(wa)).toEqual({ ok: false, error: WHATSAPP_NOT_AVAILABLE })
    expect(build(wa, { whatsappEnabled: true })).toMatchObject({ ok: true, line: {
      kind: 'treatments', deliveryMethod: 'whatsapp', deliveryWhatsapp: true, deliveryEmail: false,
      recipientPhone: '50766123456', recipientEmail: null, unitPriceCents: 23005 } })
    // An old bag line: no method, only a phone.
    expect(build({ deliveryMethod: undefined, recipientEmail: undefined, recipientPhone: '50766123456' })).toEqual({ ok: false, error: WHATSAPP_NOT_AVAILABLE })
  })
  it('still takes a treatment card saved in a bag before WhatsApp was offered', () => {
    expect(build({}, { whatsappEnabled: true })).toMatchObject({ ok: true, line: { deliveryMethod: 'email', deliveryWhatsapp: false, recipientEmail: 'ana@example.com', recipientPhone: null } })
  })
  it('keeps the recipient rules of every gift card', () => {
    expect(build({ recipientName: ' ' })).toEqual({ ok: false, error: 'Indica el nombre de quien recibe' })
    expect(build({ deliveryDate: '2026-12-01' })).toEqual({ ok: false, error: 'La fecha de envío debe ser hoy o después' })
  })
  // The selection comes from the browser: a malformed one is refused, never thrown on.
  it('refuses a selection that is not shaped like one', () => {
    const malformed: unknown[] = [
      null, 'x', 7, [], {}, { treatments: 'x' }, { treatments: null }, { treatments: [null] }, { treatments: ['101'] },
      { treatments: [{ id: '101', qty: 1 }] }, { treatments: [{ id: 101 }] }, { treatments: [{ id: 101, qty: '2' }] },
      { treatments: [{ id: 101, qty: 1 }], promotionId: 5 }, { treatments: [{ id: 101, qty: 1 }], promotionId: {} },
    ]
    for (const selection of malformed) {
      expect(build({ selection: selection as TreatmentSelection }), JSON.stringify(selection))
        .toEqual({ ok: false, error: TREATMENT_CARD_INVALID })
    }
  })
})

describe('adminCardSummary', () => {
  it('keeps what the admin list shows of a card and drops the rest of the row', () => {
    expect(adminCardSummary({ id: 'g1', order_number: 'MO-001234-G1', status: 'fulfilled', mindbody_error: null,
      treatment_names: ['Masaje Relajante', 'Masaje Relajante'], promotion_name: 'Promo Navidad', buyer_email: 'juan@x.co' } as never))
      .toEqual({ id: 'g1', order_number: 'MO-001234-G1', status: 'fulfilled', mindbody_error: null, treatments: '2× Masaje Relajante', promotion_name: 'Promo Navidad' })
  })
  it('summarises a card from before the new columns', () => {
    expect(adminCardSummary({ id: 'g2', order_number: 'MO-001234-G2', status: 'paid' }))
      .toEqual({ id: 'g2', order_number: 'MO-001234-G2', status: 'paid', mindbody_error: null, treatments: null, promotion_name: null })
  })
})

describe('a gift card with a sender name ("De parte de")', () => {
  const card = (o: Partial<BagGiftCardInput> = {}): BagGiftCardInput =>
    ({ catalogItemId: 'i1', recipientName: 'María', recipientEmail: 'm@x.co', deliveryMethod: 'email', ...o })

  it('cleans the name on a catalogue card and on a treatment card', () => {
    const r = buildGiftCardLine(card({ fromName: '  Ana \t  y   Luis ' }), item, opts)
    expect(r.ok && r.line.fromName).toBe('Ana y Luis')
    const t = buildTreatmentCardLine(
      { ...card({ fromName: 'x'.repeat(200) }), catalogItemId: undefined, selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005 },
      options, { whatsappEnabled: false, todayIso: '2026-12-03' })
    expect(t.ok && t.line.fromName).toBe('x'.repeat(80))
  })
  it('cuts a 300-character message on whole characters (an emoji is never split)', () => {
    const r = buildGiftCardLine(card({ message: 'a'.repeat(299) + '😀😀' }), item, opts)
    expect(r.ok && r.line.message).toBe('a'.repeat(299) + '😀')
    expect(r.ok && r.line.message!.isWellFormed()).toBe(true)
  })
  it('has no name when none was given, or it is blank or not text', () => {
    for (const fromName of [undefined, '', '   ', 7 as unknown as string]) {
      const r = buildGiftCardLine(card({ fromName }), item, opts)
      expect(r.ok && r.line.fromName).toBe(null)
    }
  })
  it('writes the name on the order line only when there is one', () => {
    expect(giftCardItemExtras({ gcFromName: 'Ana' })).toEqual({ gc_from_name: 'Ana' })
    expect(giftCardItemExtras({ gcFromName: '' })).not.toHaveProperty('gc_from_name')
    expect(giftCardItemExtras({})).toEqual({})
  })
  it('writes the name on the card row only when there is one', () => {
    const base = {
      orderNumber: 'MO-001234', index: 0,
      order: { buyer_name: 'Juan', buyer_email: 'juan@x.co', buyer_phone: null, locale: 'es', location_id: 2, hasServices: false },
      item: { gc_catalog_item_id: 'i1', name_es: 'Gift Card $50', total_cents: 5000, tax_cents: 0, gc_recipient_name: 'María',
        gc_recipient_email: 'm@x.co', gc_recipient_phone: null, gc_delivery_method: 'email', gc_message: 'Hola',
        gc_delivery_date: null, gc_design_slug: 'general' },
      catalog: { kind: 'monetary' as const }, payment: { tilopay_tpt: null, tilopay_method: null }, nowIso: '2026-12-05T15:00:00.000Z',
    }
    expect(giftCardChildRow({ ...base, item: { ...base.item, gc_from_name: 'Ana' } })).toMatchObject({ from_name: 'Ana' })
    for (const gc_from_name of [null, '', undefined]) {
      expect(giftCardChildRow({ ...base, item: { ...base.item, gc_from_name } })).not.toHaveProperty('from_name')
    }
    expect(giftCardChildRow(base)).not.toHaveProperty('from_name')
  })
})

describe('a gift card picked up at a spa', () => {
  const pickup = { pickupBranches: ['cfg-cde', 'cfg-sfc'] }
  const card = (o: Partial<BagGiftCardInput> = {}): BagGiftCardInput => ({
    catalogItemId: 'i1', recipientName: 'María', deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde',
    message: 'Feliz cumple', deliveryDate: '2026-12-20', recipientEmail: 'stale@x.co', recipientPhone: '50760000000', ...o })

  it('keeps the name and message, takes the spa, and has no contact and no send day', () => {
    const r = buildGiftCardLine(card(), item, { ...opts, ...pickup })
    expect(r).toMatchObject({ ok: true, line: {
      recipientName: 'María', message: 'Feliz cumple', deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde',
      recipientEmail: null, recipientPhone: null, deliveryEmail: false, deliveryWhatsapp: false, deliveryDate: null } })
  })
  it('is refused when the spa does not offer pick-up, or none does', () => {
    const refused = { ok: false, error: 'Elige el spa donde se recoge la tarjeta' }
    const off = { ok: false, error: 'La recogida en el spa no está disponible en este momento.' }
    expect(buildGiftCardLine(card({ pickupConfigId: 'cfg-otra' }), item, { ...opts, ...pickup })).toEqual(refused)
    expect(buildGiftCardLine(card(), item, opts)).toEqual(off)
    expect(buildGiftCardLine(card(), item, { ...opts, pickupBranches: [] })).toEqual(off)
  })
  it('works for a treatment card too', () => {
    const r = buildTreatmentCardLine(
      { ...card(), catalogItemId: undefined, selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005 },
      options, { whatsappEnabled: false, todayIso: '2026-12-03', ...pickup })
    expect(r).toMatchObject({ ok: true, line: { kind: 'treatments', deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde', recipientEmail: null, deliveryDate: null } })
  })
  it('every other card has no spa', () => {
    const r = buildGiftCardLine({ catalogItemId: 'i1', recipientName: 'A', recipientEmail: 'a@b.co', deliveryMethod: 'email', pickupConfigId: 'cfg-cde' }, item, { ...opts, ...pickup })
    expect(r.ok && r.line.pickupConfigId).toBe(null)
  })
  it('writes the spa on the order line only for a pick-up card (the column comes from a hand-run migration)', () => {
    expect(giftCardItemExtras({ gcDeliveryMethod: 'pickup', gcPickupConfigId: 'cfg-cde' }))
      .toEqual({ gc_delivery_method: 'pickup', gc_pickup_config_id: 'cfg-cde' })
    expect(giftCardItemExtras({ gcDeliveryMethod: 'email' })).not.toHaveProperty('gc_pickup_config_id')
  })
  it('writes the spa on the card row only for a pick-up card, with no send day and no contact', () => {
    const base = {
      orderNumber: 'MO-001234', index: 0,
      order: { buyer_name: 'Juan', buyer_email: 'juan@x.co', buyer_phone: null, locale: 'es', location_id: 2, hasServices: false },
      item: { gc_catalog_item_id: 'i1', name_es: 'Gift Card $50', total_cents: 5000, tax_cents: 0, gc_recipient_name: 'María',
        gc_recipient_email: null, gc_recipient_phone: null, gc_delivery_method: 'pickup', gc_message: 'Hola',
        gc_delivery_date: null, gc_design_slug: 'general', gc_pickup_config_id: 'cfg-cde' },
      catalog: { kind: 'monetary' as const }, payment: { tilopay_tpt: null, tilopay_method: null }, nowIso: '2026-12-05T15:00:00.000Z',
    }
    expect(giftCardChildRow(base)).toMatchObject({
      pickup_config_id: 'cfg-cde', recipient_name: 'María', gift_message: 'Hola', recipient_email: null, recipient_phone: null,
      delivery_email: false, delivery_whatsapp: false, scheduled_send_at: null, mindbody_location_id: null })
    const email = giftCardChildRow({ ...base, item: { ...base.item, gc_delivery_method: 'email', gc_recipient_email: 'm@x.co', gc_pickup_config_id: null } })
    expect(email).not.toHaveProperty('pickup_config_id')
    const legacy = giftCardChildRow({ ...base, item: { ...base.item, gc_delivery_method: null, gc_pickup_config_id: undefined } })
    expect(legacy).not.toHaveProperty('pickup_config_id')
  })
})
