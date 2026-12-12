import { describe, it, expect } from 'vitest'
import { buildOrderReceiptData, buildSingleCardReceiptData, deliveryLine, purchaseDateLabel, valueLabel, moneyLabel, noticeCardLabel, noticeCardLine, pickupNoticeEmail, type ReceiptChild } from './orderReceipt'
import { orderReceiptEmail } from '@/lib/email/templates/orderReceipt'
import type { LoadedOrder } from './pipeline'

const now = new Date('2026-12-01T17:20:00Z')
const child = (n: number, over: Partial<ReceiptChild> = {}): ReceiptChild => ({
  order_number: `MO-0003F8-G${n}`,
  item_name: 'Gift Card $50',
  recipient_name: n === 1 ? 'Ana Pérez' : 'Luis Gómez',
  recipient_email: n === 1 ? 'ana@example.com' : null,
  recipient_phone: null,
  delivery_email: n === 1,
  delivery_whatsapp: false,
  scheduled_send_at: null,
  total_cents: 5000,
  base_amount_cents: 5000,
  itbms_cents: 0,
  face_value_cents: 5000,
  gift_card_id: `card-${n}`,
  ...over,
})
const item = (n: number) => ({
  id: `it-${n}`, item_type: 'gift_card' as const, quantity: 1, name_es: 'Gift Card $50', name_en: 'Gift Card $50',
  unit_price_cents: 5000, discount_cents: 0, tax_rate_code: '00', tax_cents: 0, total_cents: 5000,
  mindbody_session_type_id: null, mindbody_pricing_option_id: null, mindbody_appointment_ids: null, staff_id: null,
  staff_requested: false, appointment_start: null, duration_minutes: null, is_addon: false, gc_catalog_item_id: 'c1',
  gc_serial: null, gc_recipient_name: n === 1 ? 'Ana Pérez' : 'Luis Gómez', gc_recipient_email: null, gc_message: null,
  gc_delivery_date: null, sort_order: n,
})
const loaded = (over: Partial<LoadedOrder['order']> = {}): LoadedOrder => ({
  order: {
    id: 'o1', order_number: 'MO-0003F8', status: 'captured', failure_code: null, mindbody_client_id: null,
    buyer_name: 'Juan Vansice', buyer_email: 'juan@example.com', buyer_phone: null, locale: 'es', location_id: 2,
    subtotal_cents: 10000, discount_cents: 0, tax_cents: 0, total_cents: 10000, promo_code: null,
    mindbody_sale_id: null, posting_attempts: 0, booked_at: null, captured_at: '2026-12-01T17:19:00Z', notes: null,
    created_at: '2026-12-01T17:18:20Z',
    ...over,
  },
  items: [item(1), item(2)],
  payments: [{ id: 'p1', kind: 'tilopay', amount_cents: 10000, status: 'captured', tilopay_tpt: '6575397', tilopay_auth: '123456', tilopay_method: '||Visa|4242', mindbody_tender: null, gc_barcode: null }],
})
const cards = new Map([
  ['card-1', { view_token: 'tokA', serial: 'MO000001' }],
  ['card-2', { view_token: 'tokB', serial: 'MO000002' }],
])

describe('labels', () => {
  it('formats money and card values', () => {
    expect(valueLabel(5000)).toBe('$50')
    expect(valueLabel(5350)).toBe('$53.50')
    expect(moneyLabel(5000)).toBe('$50.00')
  })
  it('shows the purchase time in Panama, not UTC', () => {
    // 17:19 UTC = 12:19 in Panama (UTC-5, no daylight saving)
    expect(purchaseDateLabel('2026-12-01T17:19:00Z', 'es')).toMatch(/1 de diciembre de 2026.*12:19/)
    // 03:30 UTC on Dec 2 is still Dec 1 in Panama
    expect(purchaseDateLabel('2026-12-02T03:30:00Z', 'en')).toMatch(/December 1, 2026/)
  })
  it('describes each delivery', () => {
    expect(deliveryLine(child(1), 'es', now)).toBe('enviada por correo a ana@example.com')
    expect(deliveryLine(child(2), 'es', now)).toBe('la entregas tú')
    expect(deliveryLine(child(1, { scheduled_send_at: '2026-12-24T14:00:00.000Z' }), 'es', now)).toBe('se enviará por correo a ana@example.com el 24 de diciembre')
    // a scheduled date already in the past reads as sent
    expect(deliveryLine(child(1, { scheduled_send_at: '2026-11-30T14:00:00.000Z' }), 'en', now)).toBe('sent by email to ana@example.com')
  })
})

describe('bag order receipt', () => {
  const data = buildOrderReceiptData({ loaded: loaded(), children: [child(2), child(1)], cards, siteUrl: 'https://www.mimosaretreat.com', now })
  it('lists every card with its own links, matched by child number', () => {
    expect(data.lines).toHaveLength(2)
    expect(data.lines[0]).toMatchObject({ kind: 'gift_card', recipientName: 'Ana Pérez', valueLabel: '$50', serial: 'MO000001', giftUrl: 'https://www.mimosaretreat.com/gift/tokA' })
    expect(data.lines[1]).toMatchObject({ recipientName: 'Luis Gómez', serial: 'MO000002', giftUrl: 'https://www.mimosaretreat.com/gift/tokB' })
    const l = data.lines[1]
    expect(l.kind === 'gift_card' && l.whatsappForwardUrl).toContain('https://wa.me/?text=')
    expect(l.kind === 'gift_card' && decodeURIComponent(l.whatsappForwardUrl!)).toContain('https://www.mimosaretreat.com/gift/tokB')
  })
  it('carries the card authorization', () => {
    expect(data.payments).toEqual([{ method: 'Visa terminada en 4242', amountLabel: '$100.00', authorization: '123456', transactionId: '6575397' }])
    expect(data.totalLabel).toBe('$100.00')
    expect(data.subtotalLabel).toBeNull()
  })
  it('shows subtotal, discount and tax only when they apply', () => {
    const d = buildOrderReceiptData({ loaded: loaded({ subtotal_cents: 10000, discount_cents: 2000, total_cents: 8000, promo_code: 'MAMA20' }), children: [child(1), child(2)], cards, siteUrl: 'https://x', now })
    expect(d).toMatchObject({ subtotalLabel: '$100.00', discountLabel: '−$20.00 (MAMA20)', taxLabel: null, totalLabel: '$80.00' })
  })
  it('a card worth more than it cost shows its value and what was paid, in dollars', () => {
    const d = buildOrderReceiptData({ loaded: loaded(), children: [child(1, { face_value_cents: 12000, base_amount_cents: 10000, total_cents: 10000, item_name: 'Gift Card Regalo 20% - 100' }), child(2)], cards, siteUrl: 'https://x', now })
    expect(d.lines[0]).toMatchObject({ valueLabel: '$120', paidLine: 'Pagaste $100 y recibes $120' })
  })
  it('still lists a card whose row does not exist yet, without links', () => {
    const d = buildOrderReceiptData({ loaded: loaded(), children: [child(1)], cards, siteUrl: 'https://x', now })
    expect(d.lines[1]).toMatchObject({ kind: 'gift_card', recipientName: 'Luis Gómez', deliveryLine: 'en preparación' })
    expect(d.lines[1].kind === 'gift_card' && d.lines[1].giftUrl).toBeFalsy()
  })
  it('ignores failed payment attempts', () => {
    const l = loaded()
    l.payments.unshift({ id: 'p0', kind: 'tilopay', amount_cents: 10000, status: 'failed', tilopay_tpt: null, tilopay_auth: null, tilopay_method: null, mindbody_tender: null, gc_barcode: null })
    expect(buildOrderReceiptData({ loaded: l, children: [child(1), child(2)], cards, siteUrl: 'https://x', now }).payments).toHaveLength(1)
  })
})

describe('receipt email', () => {
  const data = buildOrderReceiptData({ loaded: loaded(), children: [child(1), child(2)], cards, siteUrl: 'https://www.mimosaretreat.com', now })
  const { subject, html } = orderReceiptEmail(data)
  it('has the order, the authorization, both cards and all four links', () => {
    expect(subject).toBe('Recibo de tu compra en Mimosa Spa (MO-0003F8)')
    for (const s of ['MO-0003F8', 'Autorización', '123456', '6575397', 'Visa terminada en 4242', 'Ana Pérez', 'Luis Gómez', 'MO000001', 'MO000002', 'Total pagado', '$100.00']) {
      expect(html).toContain(s)
    }
    expect(html.match(/Ver gift card/g)).toHaveLength(2)
    expect(html.match(/Enviar por WhatsApp/g)).toHaveLength(2)
    expect(html).toContain('href="https://www.mimosaretreat.com/gift/tokA"')
    expect(html).toContain('href="https://www.mimosaretreat.com/gift/tokB"')
  })
  it('says it is not a tax invoice', () => {
    expect(html).toContain('no es una factura fiscal')
  })
  it('escapes what buyers type', () => {
    const d = { ...data, buyerName: '<b>x</b>', lines: [{ ...data.lines[0], recipientName: 'A "quoted" <i>name</i>' }] }
    const out = orderReceiptEmail(d as typeof data).html
    expect(out).not.toContain('<b>x</b>')
    expect(out).not.toContain('<i>name</i>')
  })
  it('English version', () => {
    const en = orderReceiptEmail({ ...data, locale: 'en' })
    expect(en.subject).toBe('Your Mimosa Spa receipt (MO-0003F8)')
    expect(en.html).toContain('View gift card')
    expect(en.html).toContain('not a tax invoice')
  })
})

describe('single-card receipt (standalone shop)', () => {
  it('uses the same format with one card and its authorization', () => {
    const d = buildSingleCardReceiptData({
      order: { ...child(1), order_number: 'GC261201-A1B2C3', buyer_name: 'Juan', buyer_email: 'juan@example.com', locale: 'es', paid_at: '2026-12-01T17:19:00Z', tilopay_method: '||American Express', tilopay_auth: '654321', tilopay_tpt: '777' },
      card: { view_token: 'tokZ', serial: 'MO000009' },
      siteUrl: 'https://www.mimosaretreat.com',
      now,
    })
    expect(d).toMatchObject({ orderNumber: 'GC261201-A1B2C3', totalLabel: '$50.00', taxLabel: null })
    expect(d.payments[0]).toEqual({ method: 'American Express', amountLabel: '$50.00', authorization: '654321', transactionId: '777' })
    expect(d.lines[0]).toMatchObject({ giftUrl: 'https://www.mimosaretreat.com/gift/tokZ', serial: 'MO000009' })
  })
  it('an experience shows what was paid, with no ITBMS line', () => {
    const d = buildSingleCardReceiptData({
      order: { ...child(1, { total_cents: 10700, base_amount_cents: 10000, itbms_cents: 700, face_value_cents: 10700 }), buyer_name: 'Juan', buyer_email: 'j@x.co', locale: 'es' },
      card: { view_token: 't', serial: 's' }, siteUrl: 'https://x', now,
    })
    expect(d).toMatchObject({ subtotalLabel: null, taxLabel: null, totalLabel: '$107.00' })
    expect(orderReceiptEmail(d).html).not.toContain('ITBMS')
  })
})

// The staff notice of a sale lists each card. Seen on 2026-12-02 (MO-0003FE):
// "Gift Card $100 $100 → Gaby Cambefort", the amount written twice.
describe('card label in the staff notice', () => {
  it('does not repeat a value the card name already says', () => {
    expect(noticeCardLabel('Gift Card $100', 10000)).toBe('Gift Card $100')
    expect(noticeCardLabel('Gift Card $50', 5000)).toBe('Gift Card $50')
  })
  it('says what a card is worth when its name does not', () => {
    expect(noticeCardLabel('Membresia Privilege - $1000', 135000)).toBe('Membresia Privilege - $1000 (vale $1,350)')
    expect(noticeCardLabel('Masaje Relajante 60 min', 10700)).toBe('Masaje Relajante 60 min (vale $107)')
  })
  it('is not fooled by a longer amount that starts the same', () => {
    expect(noticeCardLabel('Gift Card $1000', 10000)).toBe('Gift Card $1000 (vale $100)')
  })
  it('names a card that has no name', () => {
    expect(noticeCardLabel(null, 5000)).toBe('Gift Card (vale $50)')
  })
})

// Owner, 2026-12-02: with more than one card on a receipt, the buyer must be
// able to tell they are different cards.
describe('receipt with several gift cards', () => {
  const two = buildOrderReceiptData({ loaded: loaded(), children: [child(1), child(2)], cards, siteUrl: 'https://x', now })

  it('numbers each card', () => {
    expect(two.lines[0]).toMatchObject({ position: { index: 1, total: 2 } })
    expect(two.lines[1]).toMatchObject({ position: { index: 2, total: 2 } })
  })

  it('numbers a card whose row does not exist yet too', () => {
    const d = buildOrderReceiptData({ loaded: loaded(), children: [child(1)], cards, siteUrl: 'https://x', now })
    expect(d.lines[1]).toMatchObject({ deliveryLine: 'en preparación', position: { index: 2, total: 2 } })
  })

  it('writes the number on each card and says they are separate cards', () => {
    const { html } = orderReceiptEmail(two)
    expect(html).toContain('Gift card 1 de 2')
    expect(html).toContain('Gift card 2 de 2')
    expect(html).toContain('Son 2 gift cards distintas: cada una tiene su propio código y su propio enlace.')
    const en = orderReceiptEmail({ ...two, locale: 'en' }).html
    expect(en).toContain('Gift card 1 of 2')
    expect(en).toContain('These are 2 separate gift cards: each one has its own code and its own link.')
  })

  it('does not number a single card', () => {
    const l = loaded()
    l.items = [l.items[0]]
    const one = buildOrderReceiptData({ loaded: l, children: [child(1)], cards, siteUrl: 'https://x', now })
    expect(one.lines[0].kind === 'gift_card' && one.lines[0].position).toBeFalsy()
    const { html } = orderReceiptEmail(one)
    expect(html).not.toContain('Gift card 1 de')
    expect(html).not.toContain('distintas')
  })

  it('the old shop’s one-card receipt is not numbered', () => {
    const d = buildSingleCardReceiptData({
      order: { ...child(1), order_number: 'GC261201-AAAAAA', buyer_name: 'Juan', buyer_email: 'juan@example.com', locale: 'es' },
      card: { view_token: 'tokA', serial: 'MO000001' },
      siteUrl: 'https://x',
      now,
    })
    expect(d.lines[0].kind === 'gift_card' && d.lines[0].position).toBeFalsy()
  })
})

describe('receipt for a treatment gift card', () => {
  const treatmentCard = child(1, { item_name: 'Gift Card de tratamientos', total_cents: 23005, base_amount_cents: 21500,
    itbms_cents: 1505, face_value_cents: 23005, treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] })
  const data = buildOrderReceiptData({ loaded: loaded(), children: [treatmentCard, child(2)], cards, siteUrl: 'https://www.mimosaretreat.com', now })
  it('states the value put on the card and lists its treatments, one per line', () => {
    expect(data.lines[0]).toMatchObject({ name: 'Gift Card de tratamientos', valueLabel: '$230.05',
      valueLine: 'Valor de la gift card: $230.05', treatments: ['2× Masaje Relajante', 'Facial Hidratante'] })
  })
  it('adds neither to a card without treatments', () => {
    expect((data.lines[1] as { treatments?: string[] | null }).treatments ?? null).toBeNull()
    expect((data.lines[1] as { valueLine?: string | null }).valueLine ?? null).toBeNull()
  })
  it('prints both in the email, each treatment on its own line', () => {
    const { html } = orderReceiptEmail(data)
    expect(html).toContain('Valor de la gift card: $230.05')
    expect(html).toContain('Incluye:')
    expect(html).toContain('>• 2× Masaje Relajante</div>')
    expect(html).toContain('>• Facial Hidratante</div>')
  })
  it('never mentions ITBMS or a subtotal on a purchase of gift cards only', () => {
    // As the checkout stores a treatment card's order: the tax is inside the total.
    const l = loaded({ subtotal_cents: 28005, tax_cents: 1505, total_cents: 28005 })
    l.items = [{ ...l.items[0], gc_catalog_item_id: null, unit_price_cents: 23005, tax_cents: 1505, total_cents: 23005 }, l.items[1]]
    const d = buildOrderReceiptData({ loaded: l, children: [treatmentCard, child(2)], cards, siteUrl: 'https://x', now })
    expect(d).toMatchObject({ subtotalLabel: null, taxLabel: null, totalLabel: '$280.05' })
    const { html } = orderReceiptEmail(d)
    expect(html).not.toContain('ITBMS')
    expect(html).not.toContain('Subtotal')
  })
  it('still shows the ITBMS of a service bought in the same purchase', () => {
    const l = loaded({ subtotal_cents: 15700, tax_cents: 700, total_cents: 15700 })
    l.items = [l.items[0], { ...l.items[1], item_type: 'service' as const, name_es: 'Masaje Relajante', unit_price_cents: 10700, tax_cents: 700, total_cents: 10700 }]
    const d = buildOrderReceiptData({ loaded: l, children: [child(1)], cards, siteUrl: 'https://x', now })
    expect(d).toMatchObject({ subtotalLabel: '$157.00', taxLabel: '$7.00', totalLabel: '$157.00' })
  })
  it('tells staff which treatments a card holds', () => {
    expect(noticeCardLine(treatmentCard, cards.get('card-1')))
      .toBe('Gift Card de tratamientos (vale $230.05) → Ana Pérez (MO000001): 2× Masaje Relajante · Facial Hidratante')
    expect(noticeCardLine(child(2), undefined)).toBe('Gift Card $50 → Luis Gómez (s/n)')
  })
})

// A physical card picked up at a spa: the buyer is told where and that the spa
// writes when it is ready; the receipt still carries the digital card's link.
describe('receipt and staff notice of a card picked up at a spa', () => {
  const picked = child(2, { pickup_config_id: 'cfg-cde' })
  const spaNames = new Map([['cfg-cde', 'Costa del Este']])

  it('describes the delivery as a pick-up at the named spa', () => {
    expect(deliveryLine(picked, 'es', now, 'Costa del Este')).toBe('Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.')
    expect(deliveryLine(picked, 'en', now, 'Costa del Este')).toBe('To pick up at Costa del Este: we will let you know by email when it is ready.')
    expect(deliveryLine(picked, 'es', now)).toBe('Para recoger en el spa: te avisaremos por correo cuando esté lista.')
  })

  it('keeps the link to the digital card on the bag receipt', () => {
    const d = buildOrderReceiptData({ loaded: loaded(), children: [child(1), picked], cards, spaNames, siteUrl: 'https://www.mimosaretreat.com', now })
    expect(d.lines[1]).toMatchObject({
      deliveryLine: 'Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.',
      giftUrl: 'https://www.mimosaretreat.com/gift/tokB',
      serial: 'MO000002',
    })
    expect(d.lines[0]).toMatchObject({ deliveryLine: 'enviada por correo a ana@example.com' })
    expect(orderReceiptEmail(d).html).toContain('https://www.mimosaretreat.com/gift/tokB')
  })

  it('keeps the link on the standalone shop receipt too', () => {
    const d = buildSingleCardReceiptData({
      order: { ...picked, buyer_name: 'Juan', buyer_email: 'juan@example.com', locale: 'es' },
      card: { view_token: 'tokZ', serial: 'MO000009' }, spaName: 'Costa del Este', siteUrl: 'https://x', now,
    })
    expect(d.lines[0]).toMatchObject({
      deliveryLine: 'Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.',
      giftUrl: 'https://x/gift/tokZ',
    })
  })

  it('tells staff where the card is picked up', () => {
    expect(noticeCardLine(picked, cards.get('card-2'), 'Costa del Este'))
      .toBe('Gift Card $50 → Luis Gómez (MO000002) · Para recoger en Costa del Este')
    expect(noticeCardLine(child(1), cards.get('card-1'))).toBe('Gift Card $50 → Ana Pérez (MO000001)')
  })

  it('writes the spa its own notice, without saying where the sale is recorded', () => {
    const mail = pickupNoticeEmail({
      spaName: 'Costa del Este', orderNumber: 'MO-0003F8', buyerName: 'Juan <b>', buyerEmail: 'juan@example.com',
      cardLines: ['Gift Card $50 → Luis Gómez (MO000002)'],
    })
    expect(mail.subject).toBe('Para recoger en Costa del Este: 1 gift card · MO-0003F8')
    expect(mail.html).toContain('Para recoger en Costa del Este')
    expect(mail.html).toContain('Gift Card $50 → Luis Gómez (MO000002)')
    expect(mail.html).toContain('juan@example.com')
    expect(mail.html).toContain('Juan &lt;b&gt;')
    expect(mail.html).toContain('<p>Preparar la tarjeta física con su estuche y marcarla lista en «Por entregar»: el comprador recibe el aviso por correo.</p>')
    expect(mail.html).not.toMatch(/Preparen|avisen/)
    expect(mail.html).not.toMatch(/registrad|Mindbody|Origen|administraci/i)
  })
})
