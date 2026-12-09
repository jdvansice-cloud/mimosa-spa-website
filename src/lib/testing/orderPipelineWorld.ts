// Test-only world for the paid-order pipeline: an in-memory database, plus
// stand-ins for everything the pipeline reaches outside the process (the
// booking route, Tilopay, Mindbody, the gift card engine, invoicing, the
// receipt and mail). Each stand-in writes what it was asked to do into
// `world.calls`, so a test can check that an order was acted on, or left alone.
//
// The gift card engine and the receipt are stand-ins only where a test file
// mocks them (pipeline.test.ts). A test that leaves them real
// (giftCardPurchase.test.ts) runs them against the same in-memory database,
// with Mindbody and mail as the stand-ins below.
// Nothing under src/ outside *.test.ts imports this.
//
// A test file wires the stand-ins in with one line per module:
//   vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)

import { fakeSupabase, type FakeOptions, type FakeRow, type FakeTables } from './fakeSupabase'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'
import { isInternalRequest } from '@/lib/booking/internalAuth'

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
  /** The database does not answer inside the invoice step, which asks the provider for nothing (it still records the call). */
  invoiceUnanswered: false,
  /**
   * Sales already in Mindbody. `SaleDateTime` is the spa's local time with no
   * zone, the way Mindbody keeps it: '2026-12-02T19:30:07' is 7:30 pm in Panama.
   */
  mindbodySales: [] as MindbodySale[],
  /** Every `startSaleDateTime` the sales were asked for. */
  salesLookups: [] as string[],
  /** The cart of every treatment sale actually posted (not the dry runs). */
  postedCarts: [] as Array<{ items: Array<Record<string, unknown>> }>,
  /** Every email handed to the mail service, in order, with its body. */
  emails: [] as Array<{ to: string; subject: string; kind: string; html: string }>,
  /** Addresses the mail service refuses (answers not ok, nothing recorded in `emails`). */
  refusedEmailsTo: [] as string[],
  /** Addresses whose send throws instead of answering. */
  throwingEmailsTo: [] as string[],
  /** The clients Mindbody knows. Empty it for a buyer who is new to the spa. */
  mindbodyClients: [] as Array<{ Id: number; Email: string }>,
  /** How many of the next client searches Mindbody answers with an error. */
  clientSearchFailures: 0,
  /** How many of the next payment-method lists Mindbody answers empty (a 200 with nothing in it). */
  emptyPaymentMethodAnswers: 0,
  /** Gift card serials handed out so far. */
  serials: 0,
  /** The branch each gift card sale was posted at in Mindbody, by the card's number. */
  giftCardSaleBranches: [] as Array<{ serial: string | undefined; locationId: number | undefined }>,
  /** Tables whose next read the database does not answer, one read per entry. */
  failedReads: [] as string[],
  /** Every gift card Mindbody was asked to sell, with the amount paid for it. */
  giftCardSales: [] as Array<{
    giftCardId: number; amount: number; barcodeId?: string; recipientEmail?: string; giftMessage?: string
  }>,
  /**
   * What Mindbody answers as the sold card's `Value`: the amount paid (as its
   * open-value card does), a fixed figure, or nothing at all (undefined).
   */
  giftCardSaleValue: undefined as 'paid' | number | undefined,
  /**
   * What a cached reader answers instead of reading, by its cache key (e.g.
   * 'gc-shop-settings'): the copy Next's data cache would still be holding.
   */
  cached: {} as Record<string, unknown>,
  /** WhatsApp (WATI) is set up; each template sent is recorded in `calls` and, with its values, in `whatsapps`. */
  watiConfigured: false,
  /** WATI takes the request and answers "no" (a template Meta has not approved, a wrong name), with its reason in `info` as the real service writes it; nothing is recorded as sent. */
  watiRefuses: false,
  /**
   * WATI takes the message and doubts the number (`result: true,
   * validWhatsAppNumber: false`). Seen on 7 Dec 2026 for a landline, whose
   * message then failed, and on 7 and 8 Dec 2026 for two mobiles WATI had
   * never written to, whose messages arrived.
   */
  watiDoubtsNumber: false,
  /** WATI never answers a send: the sender gives up when its time limit ends, and says so. */
  watiSilent: false,
  /** Runs while WATI is being asked for a number's messages (staff press "Reenviar" meanwhile; time passes). */
  whileAskingWati: null as null | (() => void),
  /** Runs while an email is being sent (another run writes to the order meanwhile). */
  whileSendingEmail: null as null | (() => void),
  /** What WATI holds for a number, newest first, as its `getMessages` answers (asked by the delivery check). */
  watiMessages: {} as Record<string, unknown[]>,
  /** WATI does not answer when asked for a number's messages. */
  watiMessagesUnanswered: false,
  /** Every number WATI was asked about, in order. */
  watiMessageLookups: [] as string[],
  /** `secret`: the sender was asked to keep the values out of the log. `timeoutMs`: how long it may wait for WATI (null: no limit). */
  whatsapps: [] as Array<{ phone: string; template: string; parameters: Array<{ name: string; value: string }>; secret: boolean; timeoutMs: number | null }>,
  /**
   * The next reads of ONE row (`.single()`, `.maybeSingle()`), per table and in
   * order: `false` is a read the database does not answer, `true` one it
   * answers. Past the end of the list every read is answered, and a read of a
   * list uses no entry. The card engine reads its order as one row, while a
   * cron looks for its work in lists: `{ gc_orders: [false] }` is a run in which
   * the engine cannot read the order the cron found.
   */
  rowReadsAnswered: {} as Record<string, boolean[]>,
  /**
   * The same for the next reads of a LIST of rows, per table and in order. An
   * order's items and its payments are read as lists, once each time a step of
   * the pipeline reads the order: `{ order_items: [true, false] }` is a run
   * whose second read of the items is not answered.
   */
  listReadsAnswered: {} as Record<string, boolean[]>,
  /**
   * The next writes (insert, upsert, update), per table and in order: `false`
   * is a write the database does not take (nothing is stored or changed, and
   * the answer is an error), `true` one it takes. Past the end of the list
   * every write is taken. `{ gc_orders: [true, false] }` is a run whose second
   * write to its order is lost.
   */
  writesTaken: {} as Record<string, boolean[]>,
  /**
   * The same for the next INSERTS only, whatever is updated in between:
   * `{ electronic_invoices: [false] }` is a run whose next new document row is
   * not stored.
   */
  insertsTaken: {} as Record<string, boolean[]>,
}

type MindbodySale = { Id: number; SaleDateTime: string; ClientId: string; Payments: Array<{ Amount: number }> }

/** Call in beforeEach: forgets the recorded calls and the switches above (seeding replaces the tables). */
export function resetWorld(): void {
  world.calls = []
  world.tilopayRefuses = false
  world.tilopayUnanswered = null
  world.invoiceFails = false
  world.invoiceUnanswered = false
  world.mindbodySales = []
  world.salesLookups = []
  world.postedCarts = []
  world.emails = []
  world.refusedEmailsTo = []
  world.throwingEmailsTo = []
  world.mindbodyClients = [{ Id: 4001, Email: 'ana@example.com' }]
  world.clientSearchFailures = 0
  world.emptyPaymentMethodAnswers = 0
  world.serials = 0
  world.giftCardSaleBranches = []
  world.failedReads = []
  world.giftCardSales = []
  world.giftCardSaleValue = undefined
  world.cached = {}
  world.watiConfigured = false
  world.watiRefuses = false
  world.watiDoubtsNumber = false
  world.watiSilent = false
  world.whileAskingWati = null
  world.whileSendingEmail = null
  world.whatsapps = []
  world.watiMessages = {}
  world.watiMessagesUnanswered = false
  world.watiMessageLookups = []
  world.rowReadsAnswered = {}
  world.listReadsAnswered = {}
  world.writesTaken = {}
  world.insertsTaken = {}
}

const serviceTotalCents = () =>
  (world.tables.order_items ?? [])
    .filter((i) => i.item_type === 'service')
    .reduce((sum, i) => sum + (i.total_cents as number), 0)

const nextSerial = () => `MW-${String(++world.serials).padStart(6, '0')}`

// What the real database does by itself, for the tables the card engine writes.
const database: FakeOptions = {
  defaults: {
    gc_orders: () => ({
      mindbody_status: 'pending', mindbody_attempts: 0, gift_card_id: null,
      email_sent_at: null, receipt_sent_at: null, whatsapp_sent_at: null,
      whatsapp_error: null, whatsapp_delivered_at: null, whatsapp_failure_notified_at: null,
      created_at: new Date().toISOString(),
    }),
  },
  rpc: { next_online_giftcard_serial: nextSerial, next_giftcard_serial: nextSerial },
  readFails: (table, read) => {
    const at = world.failedReads.indexOf(table)
    if (at >= 0) {
      world.failedReads.splice(at, 1)
      return true
    }
    return (read.oneRow ? world.rowReadsAnswered : world.listReadsAnswered)[table]?.shift() === false
  },
  writeFails: (table, write) =>
    (write.kind === 'insert' && world.insertsTaken[table]?.shift() === false) ||
    world.writesTaken[table]?.shift() === false,
}

export const supabaseModule = {
  createClient: () => fakeSupabase(world.tables, database),
}

export const mindbodyModule = {
  // Agrees with the order's own total, as Mindbody does for a correctly priced cart.
  checkoutShoppingCart: async (cart: { test?: boolean; items?: Array<Record<string, unknown>> }) => {
    if (!cart.test) world.postedCarts.push({ items: cart.items ?? [] })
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
  searchClients: async (email: string) => {
    world.calls.push('mindbody:client-search')
    if (world.clientSearchFailures > 0) {
      world.clientSearchFailures--
      throw new Error('Mindbody API error: 500 - Internal Server Error')
    }
    return world.mindbodyClients.filter((c) => c.Email === email)
  },
  addClient: async (client: { Email: string }) => {
    world.calls.push('mindbody:client-create')
    const created = { Id: 5000 + world.mindbodyClients.length + 1, Email: client.Email }
    world.mindbodyClients.push(created)
    return created
  },
  getCustomPaymentMethods: async () => {
    world.calls.push('mindbody:payment-methods')
    if (world.emptyPaymentMethodAnswers > 0) {
      world.emptyPaymentMethodAnswers--
      return []
    }
    return [{ Id: 7, Name: 'Visa/MC Web' }, { Id: 8, Name: 'AMEX Web' }, { Id: 9, Name: 'Yappy Web' }]
  },
  // Mindbody keeps the serial it is given as the card's number.
  purchaseGiftCard: async (sale: {
    giftCardId: number
    barcodeId?: string
    locationId?: number
    purchaserClientId: string | number
    recipientEmail?: string
    giftMessage?: string
    paymentInfo: { Metadata?: Record<string, unknown> }
  }) => {
    world.calls.push(`mindbody:giftcard-sale ${sale.barcodeId} to client ${sale.purchaserClientId}`)
    world.giftCardSaleBranches.push({ serial: sale.barcodeId, locationId: sale.locationId })
    const amount = sale.paymentInfo.Metadata?.Amount as number
    world.giftCardSales.push({
      giftCardId: sale.giftCardId, amount, barcodeId: sale.barcodeId,
      ...(sale.recipientEmail !== undefined ? { recipientEmail: sale.recipientEmail } : {}),
      ...(sale.giftMessage !== undefined ? { giftMessage: sale.giftMessage } : {}),
    })
    const value = world.giftCardSaleValue === 'paid' ? amount : world.giftCardSaleValue
    return value === undefined ? { BarcodeId: sale.barcodeId } : { BarcodeId: sale.barcodeId, Value: value }
  },
}

export const emailModule = {
  isEmailConfigured: () => true,
  sendEmail: async (mail: { to: string; subject: string; kind?: string; html?: string }) => {
    world.whileSendingEmail?.()
    if (world.throwingEmailsTo.includes(mail.to)) throw new Error('mail service unreachable')
    if (world.refusedEmailsTo.includes(mail.to)) return { ok: false, error: 'refused' }
    world.emails.push({ to: mail.to, subject: mail.subject, kind: mail.kind ?? 'purchase', html: mail.html ?? '' })
    return { ok: true, id: `email-${world.emails.length}` }
  },
}

// WhatsApp delivery is off in the shop settings these tests seed, and WATI is
// not set up unless a test says so (world.watiConfigured).
export const watiModule = {
  isWatiConfigured: () => world.watiConfigured,
  sendTemplateMessage: async (
    phone: string,
    template: string,
    parameters: Array<{ name: string; value: string }> = [],
    options: { secret?: boolean; timeoutMs?: number } = {}
  ) => {
    if (!world.watiConfigured) return { result: false, error: 'not configured' }
    if (world.watiSilent) return { result: false, error: 'WATI did not answer' }
    if (world.watiRefuses) return { result: false, info: 'Template not found' }
    // As the real sender does (lib/booking/wati.ts): nothing leaves for a number no message can go to.
    if (!isSendableWhatsAppNumber(phone)) return { result: false, error: 'placeholder phone' }
    world.calls.push(`whatsapp:${template} to ${phone}`)
    world.whatsapps.push({ phone, template, parameters, secret: options.secret === true, timeoutMs: options.timeoutMs ?? null })
    if (world.watiDoubtsNumber) return { result: true, validWhatsAppNumber: false }
    return { result: true, validWhatsAppNumber: true }
  },
  getRecentMessages: async (phone: string) => {
    world.watiMessageLookups.push(phone)
    const items = world.watiMessages[phone] ?? []
    world.whileAskingWati?.()
    if (world.watiMessagesUnanswered) return { ok: false as const, error: 'HTTP 500' }
    return { ok: true as const, items }
  },
}

// Outside Next there is no data cache: the cached readers simply read, unless
// a test pins what the cache holds under the reader's key (world.cached).
export const nextCacheModule = {
  unstable_cache: <A extends unknown[], R>(read: (...args: A) => Promise<R>, keyParts?: string[]) =>
    async (...args: A): Promise<R> => {
      const key = (keyParts ?? []).join('/')
      return key in world.cached ? (world.cached[key] as R) : read(...args)
    },
  revalidateTag: () => {},
}

const tilopayCall = (name: string) => async () => {
  world.calls.push(`tilopay:${name}`)
  if (world.tilopayUnanswered) {
    return { ok: false, raw: { error: 'socket hang up' }, unanswered: world.tilopayUnanswered }
  }
  return { ok: !world.tilopayRefuses, raw: {} }
}
export const tilopayModule = {
  // The redirect back from the payment page carries Tilopay's own signature.
  verifyTilopayHash: () => true,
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
  // Nothing to share: the stand-ins above ask Mindbody for nothing.
  purchaseLookups: () => ({}),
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
    if (world.invoiceUnanswered) {
      return { ok: false, unanswered: true, error: 'the invoice of order o1 could not be read: the database did not answer' }
    }
    if (world.invoiceFails) return { ok: false, error: 'el PAC no responde' }
    return { ok: true, skipped: true, reason: 'efactura no configurada' }
  },
  emitCreditNoteForOrder: async () => {
    world.calls.push('credit-note')
    return { ok: true, skipped: true, reason: 'efactura no configurada' }
  },
}

/**
 * The real route books for the client the body names only when the call
 * carries the site's own credential (CRON_SECRET, see internalAuth.ts), and
 * answers 401 otherwise. A test that sets CRON_SECRET gets the same check here;
 * without it there is no credential to check.
 */
const refusedByTheBookRoute = (url: unknown, init?: RequestInit): Response | null => {
  if (!process.env.CRON_SECRET || isInternalRequest(new Request(String(url), init))) return null
  world.calls.push('book refused')
  return Response.json({ error: 'Se requiere iniciar sesión para reservar' }, { status: 401 })
}

/** Stand-in for POST /api/mindbody/book, which the pipeline calls with fetch. */
export const bookRoute = async (url: unknown, init?: RequestInit) => {
  const refused = refusedByTheBookRoute(url, init)
  if (refused) return refused
  world.calls.push('book')
  return Response.json({ success: true, appointments: [{ Id: 501 }], confirmationNumber: 'MB-501' })
}

/** The same route answering that the time was taken while the customer paid. */
export const slotTakenRoute = async (url: unknown, init?: RequestInit) => {
  const refused = refusedByTheBookRoute(url, init)
  if (refused) return refused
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

/**
 * `count` $100 gift cards for Luis in one purchase, charged to a Visa, plus
 * what the real card engine reads to issue them: a catalogue item mapped to a
 * Mindbody gift card, and the shop settings with the address staff notices go to.
 */
export function seedPaidCardPurchase(count: number): void {
  seedCardPurchase(
    count,
    { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z' },
    { status: 'captured', tilopay_tpt: '6590904', tilopay_method: '||Visa|4242' }
  )
}

/** The same purchase; by default the buyer is still on the payment page. */
export function seedCardPurchase(count: number, order: FakeRow = {}, payment: FakeRow = {}): void {
  seedGiftCardOrder(
    { subtotal_cents: count * 10000, total_cents: count * 10000, ...order },
    { amount_cents: count * 10000, ...payment }
  )
  const line = world.tables.order_items[0]
  world.tables.order_items = Array.from({ length: count }, (_, n) => ({ ...line, id: `i${n + 1}`, sort_order: n }))
  seedCardEngine()
}

/**
 * One treatment gift card for Luis, paid by Visa: two relaxing massages and a
 * facial, $215.00 plus $15.05 ITBMS, the way POST /api/checkout stores it.
 * The shop sells it in Mindbody as the open-value card 10121, which takes the
 * amount paid as its value. `line` replaces fields of the order line.
 */
export function seedTreatmentCardPurchase(line: FakeRow = {}): void {
  seedCardPurchase(
    1,
    { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z', subtotal_cents: 23005, total_cents: 23005, tax_cents: 1505 },
    { status: 'captured', tilopay_tpt: '6590904', tilopay_method: '||Visa|4242', amount_cents: 23005 }
  )
  world.tables.order_items[0] = {
    ...world.tables.order_items[0],
    name_es: 'Gift Card de tratamientos',
    unit_price_cents: 23005,
    total_cents: 23005,
    tax_cents: 1505,
    tax_rate_code: '01',
    gc_catalog_item_id: null,
    gc_face_value_cents: 23005,
    gc_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'],
    gc_delivery_method: 'email',
    ...line,
  }
  world.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = 10121
  world.giftCardSaleValue = 'paid'
}

/** What the real card engine reads besides the order (see seedPaidCardPurchase). */
export function seedCardEngine(): void {
  world.tables.gc_catalog_items = [{ id: 'cat1', kind: 'monetary', mindbody_giftcard_id: 555, mindbody_layout_id: null }]
  world.tables.gc_shop_settings = [{
    id: 1, notify_email: 'ventas@mimosa.example', default_mindbody_location_id: 1, serial_config_id: null,
    whatsapp_delivery_enabled: false,
  }]
  world.tables.gift_cards = []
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
