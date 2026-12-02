// Test-only world for the paid-order pipeline: an in-memory database, plus
// stand-ins for everything the pipeline reaches outside the process (the
// booking route, Tilopay, Mindbody, the gift card engine, invoicing and the
// receipt). Each stand-in writes what it was asked to do into `world.calls`,
// so a test can check that an order was acted on, or left alone.
// Nothing under src/ outside *.test.ts imports this.
//
// A test file wires the stand-ins in with one line per module:
//   vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)

import { fakeSupabase, type FakeRow, type FakeTables } from './fakeSupabase'

export const world = {
  tables: {} as FakeTables,
  calls: [] as string[],
  /** Tilopay answers "no" to a capture, void or refund (it still records the call). */
  tilopayRefuses: false,
  /**
   * There is no answer from Tilopay to a capture, void or refund: 'not_sent'
   * (it could not be reached, nothing was asked) or 'no_answer' (the request
   * went out and nothing came back).
   */
  tilopayUnanswered: null as null | 'not_sent' | 'no_answer',
  /** The invoice cannot be issued (it still records the call). */
  invoiceFails: false,
  /**
   * Sales already in Mindbody. `SaleDateTime` is the spa's local time with no
   * zone, the way Mindbody keeps it: '2026-12-02T19:30:07' is 7:30 pm in Panama.
   */
  mindbodySales: [] as MindbodySale[],
  /** Every `startSaleDateTime` the sales were asked for. */
  salesLookups: [] as string[],
}

type MindbodySale = { Id: number; SaleDateTime: string; ClientId: string; Payments: Array<{ Amount: number }> }

/** Call in beforeEach: forgets the recorded calls and the switches above (seeding replaces the tables). */
export function resetWorld(): void {
  world.calls = []
  world.tilopayRefuses = false
  world.tilopayUnanswered = null
  world.invoiceFails = false
  world.mindbodySales = []
  world.salesLookups = []
}

const serviceTotalCents = () =>
  (world.tables.order_items ?? [])
    .filter((i) => i.item_type === 'service')
    .reduce((sum, i) => sum + (i.total_cents as number), 0)

export const supabaseModule = {
  createClient: () => fakeSupabase(world.tables),
}

export const mindbodyModule = {
  // Agrees with the order's own total, as Mindbody does for a correctly priced cart.
  checkoutShoppingCart: async (cart: { test?: boolean }) => {
    world.calls.push(cart.test ? 'mindbody:preflight' : 'mindbody:sale')
    return cart.test ? { GrandTotal: serviceTotalCents() / 100 } : { SaleId: 9001 }
  },
  getGiftCardBalance: async () => null,
  // Like Mindbody, reads the start as local time: both sides are local ISO
  // strings with no zone, which compare as text.
  getRecentSales: async ({ startSaleDateTime }: { startSaleDateTime: string }) => {
    world.salesLookups.push(startSaleDateTime)
    return world.mindbodySales.filter((sale) => sale.SaleDateTime >= startSaleDateTime)
  },
}

const tilopayCall = (name: string) => async () => {
  world.calls.push(`tilopay:${name}`)
  if (world.tilopayUnanswered) {
    return { ok: false, raw: { error: 'socket hang up' }, unanswered: world.tilopayUnanswered }
  }
  return { ok: !world.tilopayRefuses, raw: {} }
}
export const tilopayModule = {
  captureTilopayPayment: tilopayCall('capture'),
  voidTilopayPayment: tilopayCall('void'),
  refundTilopayPayment: tilopayCall('refund'),
}

export const fulfillmentModule = {
  // The real engine mints the card, registers it in Mindbody and delivers it.
  fulfillOrder: async (gcOrderId: string) => {
    const row = world.tables.gc_orders.find((r) => r.id === gcOrderId)!
    world.calls.push(`giftcard:issue ${row.order_number}`)
    row.status = 'fulfilled'
  },
  resolvePaymentInfo: async () => ({ paymentInfo: { Metadata: { Id: 7 } } }),
  tenderNameFor: () => 'Visa/MC Web',
}

export const orderReceiptModule = {
  // Like the real one, there is no receipt for an order without gift cards.
  sendOrderReceipt: async (_supabase: unknown, loaded: { items: Array<{ item_type: string }> }) => {
    if (!loaded.items.some((i) => i.item_type === 'gift_card')) return { sent: false, reason: 'no_gift_cards' }
    world.calls.push('receipt')
    return { sent: true }
  },
}

export const efacturaModule = {
  emitInvoiceForOrder: async () => {
    world.calls.push('invoice')
    if (world.invoiceFails) return { ok: false, error: 'el PAC no responde' }
    return { ok: true, skipped: true, reason: 'efactura no configurada' }
  },
  emitCreditNoteForOrder: async () => {
    world.calls.push('credit-note')
    return { ok: true, skipped: true, reason: 'efactura no configurada' }
  },
}

/** Stand-in for POST /api/mindbody/book, which the pipeline calls with fetch. */
export const bookRoute = async () => {
  world.calls.push('book')
  return Response.json({ success: true, appointments: [{ Id: 501 }], confirmationNumber: 'MB-501' })
}

/** The same route answering that the time was taken while the customer paid. */
export const slotTakenRoute = async () => {
  world.calls.push('book')
  return Response.json({ success: false, timeUnavailable: true }, { status: 409 })
}

/** The seeded order with its payments, the way the admin list is given it. */
export const listedOrder = () => ({
  status: world.tables.orders[0].status as string,
  failure_code: world.tables.orders[0].failure_code as string | null,
  payments: world.tables.order_payments.map((p) => ({ kind: p.kind as string, status: p.status as string })),
})

const orderRow = (over: FakeRow): FakeRow => ({
  id: 'o1',
  order_number: 'MO-0004AB',
  status: 'totals_verified',
  failure_code: null,
  failure_detail: null,
  mindbody_client_id: null,
  buyer_name: 'Ana Pérez',
  buyer_email: 'ana@example.com',
  buyer_phone: null,
  locale: 'es',
  location_id: 1,
  subtotal_cents: 10000,
  discount_cents: 0,
  tax_cents: 0,
  total_cents: 10000,
  promo_code: null,
  mindbody_sale_id: null,
  posting_attempts: 0,
  booked_at: null,
  captured_at: null,
  notes: null,
  ...over,
})

const cardPayment = (over: FakeRow): FakeRow => ({
  id: 'p1',
  order_id: 'o1',
  kind: 'tilopay',
  amount_cents: 10000,
  status: 'pending',
  tilopay_tpt: null,
  tilopay_method: null,
  mindbody_tender: null,
  gc_barcode: null,
  ...over,
})

/** One $100 gift card paid by card. Defaults to an order still waiting for its payment. */
export function seedGiftCardOrder(order: FakeRow = {}, payment: FakeRow = {}): void {
  world.tables = {
    orders: [orderRow(order)],
    order_items: [{
      id: 'i1', order_id: 'o1', item_type: 'gift_card', quantity: 1, name_es: 'Gift Card $100', name_en: null,
      unit_price_cents: 10000, discount_cents: 0, tax_rate_code: '00', tax_cents: 0, total_cents: 10000,
      gc_catalog_item_id: 'cat1', gc_serial: null, gc_recipient_name: 'Luis', gc_recipient_email: 'luis@example.com',
      gc_message: null, gc_delivery_date: null, sort_order: 0,
    }],
    order_payments: [cardPayment(payment)],
    gc_catalog_items: [{ id: 'cat1', kind: 'monetary' }],
    gc_orders: [],
  }
}

/** One $100 massage paid by card. Defaults to an order still waiting for its payment. */
export function seedServiceOrder(order: FakeRow = {}, payment: FakeRow = {}): void {
  world.tables = {
    orders: [orderRow({ mindbody_client_id: '100', ...order })],
    order_items: [{
      id: 'i1', order_id: 'o1', item_type: 'service', quantity: 1, name_es: 'Masaje relajante', name_en: null,
      unit_price_cents: 10000, discount_cents: 0, tax_rate_code: '00', tax_cents: 0, total_cents: 10000,
      mindbody_session_type_id: 11, mindbody_pricing_option_id: 22, mindbody_appointment_ids: null,
      staff_id: null, staff_requested: false, appointment_start: '2026-12-10T15:00:00', duration_minutes: 60,
      is_addon: false, sort_order: 0,
    }],
    order_payments: [cardPayment(payment)],
    gc_orders: [],
  }
}

/** A $100 massage and a $100 gift card in one bag, paid by card. */
export function seedMixedOrder(order: FakeRow = {}, payment: FakeRow = {}): void {
  seedServiceOrder({ subtotal_cents: 20000, total_cents: 20000, ...order }, { amount_cents: 20000, ...payment })
  world.tables.order_items.push({
    id: 'i2', order_id: 'o1', item_type: 'gift_card', quantity: 1, name_es: 'Gift Card $100', name_en: null,
    unit_price_cents: 10000, discount_cents: 0, tax_rate_code: '00', tax_cents: 0, total_cents: 10000,
    gc_catalog_item_id: 'cat1', gc_serial: null, gc_recipient_name: 'Luis', gc_recipient_email: 'luis@example.com',
    gc_message: null, gc_delivery_date: null, sort_order: 1,
  })
  world.tables.gc_catalog_items = [{ id: 'cat1', kind: 'monetary' }]
}
