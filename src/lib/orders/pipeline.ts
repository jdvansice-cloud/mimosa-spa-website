import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  checkoutShoppingCart,
  getGiftCardBalance,
  getRecentSales,
  type CheckoutPayment,
} from '@/lib/booking/mindbody'
import {
  captureTilopayPayment,
  voidTilopayPayment,
} from '@/lib/payments/tilopay'
import { giftCardChildRow, isImmediateCapture } from './giftCardItems'
import { isPaymentClaimed } from './paidStatus'
import {
  fulfillOrder,
  purchaseLookups,
  resolvePaymentInfo,
  tenderNameFor,
  type PurchaseLookups,
} from '@/lib/giftshop/fulfillment'
import { sendOrderReceipt } from './orderReceipt'
import { centsToDollars } from './totals'
import { internalAuthHeaders } from '@/lib/booking/internalAuth'
import { SITE_URL } from '@/lib/nav'
import { PANAMA_TIMEZONE } from '@/lib/booking/constants'
import { stepTimer } from '@/lib/timing'
import type { EmitOutcome } from '@/lib/efactura/emit'

/**
 * Paid-order pipeline: authorized → booked → captured → posted → fulfilled.
 *
 * Ordering rules (proposal §5):
 *  - Book BEFORE capture: a lost slot voids the authorization — the customer
 *    is never charged for a booking that doesn't exist.
 *  - Mindbody posting runs AFTER capture and is retryable via cron; a posting
 *    failure is an ops problem, never a customer-facing one.
 *  - checkoutshoppingcart has NO idempotency: posting is single-flight per
 *    order (status-guarded claims) and re-checks /sale/sales before retrying.
 *  - Gift-card ITEMS are handed to the proven gc_orders engine (fulfillOrder)
 *    one row per item — Mindbody registration, email/WATI delivery, bonus
 *    rules and cron retries all come for free.
 */

export function ordersAdminClient(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

export interface OrderRow {
  id: string
  order_number: string
  status: string
  failure_code: string | null
  mindbody_client_id: string | null
  buyer_name: string | null
  buyer_email: string | null
  buyer_phone: string | null
  locale: string
  location_id: number
  subtotal_cents: number
  discount_cents: number
  tax_cents: number
  total_cents: number
  promo_code: string | null
  mindbody_sale_id: number | null
  posting_attempts: number
  booked_at: string | null
  captured_at: string | null
  notes: string | null
  /** As the database gave it; the payment return's first Tilopay check reads it (claimCallbackCheck). */
  created_at: string
}

export interface OrderItemRow {
  id: string
  item_type: 'service' | 'gift_card'
  quantity: number
  name_es: string
  name_en: string | null
  unit_price_cents: number
  discount_cents: number
  tax_rate_code: string
  tax_cents: number
  total_cents: number
  mindbody_session_type_id: number | null
  mindbody_pricing_option_id: number | null
  mindbody_appointment_ids: number[] | null
  staff_id: number | null
  staff_requested: boolean
  appointment_start: string | null
  duration_minutes: number | null
  is_addon: boolean
  gc_catalog_item_id: string | null
  gc_serial: string | null
  gc_recipient_name: string | null
  gc_recipient_email: string | null
  gc_message: string | null
  gc_delivery_date: string | null
  // Added by hand-run migrations: may be absent until applied.
  gc_recipient_phone?: string | null
  gc_delivery_method?: string | null
  gc_design_slug?: string | null
  gc_face_value_cents?: number | null
  // A treatment card's (migration 20261203_treatment_gift_cards).
  gc_treatment_names?: string[] | null
  gc_promotion_id?: string | null
  gc_promotion_name?: string | null
  // A pick-up card's spa (pick-up migration).
  gc_pickup_config_id?: string | null
  // A card's "De parte de" name (migration 20261208_gc_from_name). Read with '*', so absent before it.
  gc_from_name?: string | null
  sort_order: number
}

export interface OrderPaymentRow {
  id: string
  kind: 'tilopay' | 'gift_card' | 'pay_at_spa'
  amount_cents: number
  status: string
  tilopay_tpt: string | null
  tilopay_auth?: string | null
  tilopay_method: string | null
  mindbody_tender: string | null
  gc_barcode: string | null
}

export interface LoadedOrder {
  order: OrderRow
  items: OrderItemRow[]
  payments: OrderPaymentRow[]
}

/**
 * The order with its items and its payments, or null when the database
 * answers that there is no such order.
 *
 * Throws when the database did not answer for the order, its items or its
 * payments. Supabase answers `{ data, error }` instead of throwing, and a read
 * that was not answered is not an empty answer: an order taken to have no
 * items is one with nothing to book, a card that was charged at once and no
 * gift card to issue; one taken to have no payments has no hold to capture or
 * release, no gift card that paid part of it and no payment method; and a real
 * order is not one that does not exist. Every caller stops there with the
 * order as it was, and whatever runs it next (the buyer's page loaded again,
 * the orders cron, the button pressed again) reads it afresh.
 */
export async function loadOrder(
  supabase: SupabaseClient,
  orderId: string
): Promise<LoadedOrder | null> {
  // The three reads do not depend on each other: asked together, one wait.
  // maybeSingle, not single: "no such order" is then an answer with no row and
  // no error, which an error can be told from.
  const [order, items, payments] = await Promise.all([
    supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
    supabase.from('order_items').select('*').eq('order_id', orderId).order('sort_order'),
    supabase.from('order_payments').select('*').eq('order_id', orderId),
  ])
  // Asked for by something that is not an id at all (a mangled link): the
  // database says so with an error, and that is an answer. No order has it.
  if (order.error?.code === NOT_A_UUID) return null
  if (order.error) throw orderNotRead(orderId, null, order.error)
  if (items.error) throw orderNotRead(orderId, 'items', items.error)
  if (payments.error) throw orderNotRead(orderId, 'payments', payments.error)
  if (!order.data) return null
  return { order: order.data, items: items.data ?? [], payments: payments.data ?? [] }
}

/** Postgres: "invalid input syntax for type uuid". */
const NOT_A_UUID = '22P02'

const orderNotRead = (orderId: string, part: 'items' | 'payments' | null, error: { message: string }) =>
  new Error(`order ${orderId} could not be read${part ? ` (its ${part})` : ''}: ${error.message}`)

const nowIso = () => new Date().toISOString()

/**
 * Writes to the order, and answers whether the database took the write.
 * Supabase answers `{ error }` instead of throwing, and a write that was not
 * answered saved nothing that can be counted on. It is logged here; what it
 * means for the step that made it is the caller's to say.
 */
async function setOrder(
  supabase: SupabaseClient,
  orderId: string,
  patch: Record<string, unknown>
): Promise<boolean> {
  const { error } = await supabase.from('orders').update({ ...patch, updated_at: nowIso() }).eq('id', orderId)
  if (error) console.error(`order ${orderId}: a write was not taken (${Object.keys(patch).join(', ')}):`, error.message)
  return !error
}

async function fail(
  supabase: SupabaseClient,
  orderId: string,
  code: string,
  detail: string
) {
  // Through setOrder so a failure the database did not take is at least in
  // the log: without the code on the order, nothing else says the run failed.
  await setOrder(supabase, orderId, { failure_code: code, failure_detail: detail.slice(0, 500) })
}

/**
 * The calendar date at the spa (YYYY-MM-DD) of a moment stored in UTC.
 * Mindbody keeps and filters its sales in the spa's local time, and from 7 pm
 * in Panama the UTC date is already the next day.
 */
const spaLocalDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: PANAMA_TIMEZONE }).format(new Date(iso))

const serviceItems = (l: LoadedOrder) => l.items.filter(i => i.item_type === 'service')
/** The order's appointment exists in Mindbody: its ids are on a service line, written as soon as it is booked. */
const hasAppointment = (l: LoadedOrder) => serviceItems(l).some(i => (i.mindbody_appointment_ids ?? []).length > 0)
const giftCardItems = (l: LoadedOrder) => l.items.filter(i => i.item_type === 'gift_card')
const tilopayPayment = (l: LoadedOrder) => l.payments.find(p => p.kind === 'tilopay')
const giftCardPayments = (l: LoadedOrder) => l.payments.filter(p => p.kind === 'gift_card')

export type PipelineOutcome =
  | { ok: true }
  | { ok: false; reason: 'slot_lost' | 'capture_failed' | 'posting_failed' | 'not_found' | 'not_paid' }

/**
 * Run everything that follows a successful authorization (or a full-gift-card
 * "payment"). Safe to re-run: every step is status/timestamp-guarded.
 * `origin` is the deployment origin (request.nextUrl.origin), used only in the
 * admin links the log lines give; the booking call goes to SITE_URL.
 *
 * Only for an order whose payment was claimed. The caller claims it first (the
 * verified redirect, Tilopay's own record, a full gift-card cover, an admin
 * capture) by moving the order out of `totals_verified`; for any order that
 * was not claimed this returns `not_paid` and touches nothing.
 *
 * `stopOnceCharged` ends the run after steps 1 and 2: the appointment is
 * booked and the money is in, which is all the buyer's next page depends on.
 * The checkout callback answers the buyer at that point and runs the pipeline
 * again after its response for the rest (invoice, Mindbody sale, gift cards,
 * receipt), which a plain run picks up without booking or capturing again.
 */
export async function runPaidOrderPipeline(
  orderId: string,
  origin: string,
  opts: { stopOnceCharged?: boolean } = {}
): Promise<PipelineOutcome> {
  const supabase = ordersAdminClient()
  let loaded = await loadOrder(supabase, orderId)
  if (!loaded) return { ok: false, reason: 'not_found' }

  // Nothing below asks whether the money came in: the steps only look at what
  // is still undone, so an unpaid order would be booked, marked captured,
  // posted and have its gift cards issued. Checked here, once, for every
  // caller (callback, checkout, cron, admin actions, payment recovery).
  if (!isPaymentClaimed(loaded.order.status)) return { ok: false, reason: 'not_paid' }

  // The status says the payment was claimed; the card row says what became of
  // the money. A hold that was released or a charge that was refunded is gone,
  // even if the order's own status was never updated to say so.
  const card = tilopayPayment(loaded)
  if (card && (card.status === 'voided' || card.status === 'refunded')) return { ok: false, reason: 'not_paid' }

  // Where the time of this run goes, logged when it ends, and the Mindbody
  // lookups its sales and cards share (see PurchaseLookups).
  const timer = stepTimer()
  const lookups = purchaseLookups()
  const orderNumber = loaded.order.order_number
  const ended = (outcome: PipelineOutcome, how = outcome.ok ? 'finished' : `stopped (${outcome.reason})`) => {
    console.log(`order ${orderNumber} ${how} in ${timer.elapsed()}: ${timer.summary()}`)
    return outcome
  }

  // ---- STEP 1: book appointments (before any money is captured) ----
  if (serviceItems(loaded).length > 0 && !loaded.order.booked_at) {
    // A booking is written in two places: the appointment's ids on the order's
    // line, then "booked" on the order. A line that carries them is booked,
    // whatever the order says: its mark was not saved. Booking again would
    // leave the buyer two appointments, or find the time taken by the first
    // one and cancel as "slot lost" an order that may already be charged (the
    // callback runs the order twice in one request). The order is put right
    // instead, as it is for a charge whose card row was not saved.
    if (!hasAppointment(loaded)) {
      const booking = loaded
      const outcome = await timer.step('booking', () => bookOrderServices(supabase, booking, origin))
      if (!outcome.ok) return ended(outcome)
      loaded = (await loadOrder(supabase, orderId))!
    }
    if (!loaded.order.booked_at && hasAppointment(loaded)) {
      await setOrder(supabase, orderId, {
        booked_at: nowIso(),
        // Only an order that has gone no further: one already charged keeps its status.
        ...(loaded.order.status === 'authorized' ? { status: 'booked' } : {}),
      })
    }
  }

  // ---- STEP 2: capture the card hold ----
  const tp = tilopayPayment(loaded)
  // Never capture a gift-card-only order: its charge was created with
  // capture:1 and is already captured. Two independent guards (no services,
  // or the payment row is already captured) so a replay can't double-capture.
  //
  // An order with a service goes on only once its card row says `captured`.
  // Whatever else the row says, the capture is attempted now, and a refusal
  // stops the pipeline: `authorized` is the normal case, `pending` an order
  // claimed just before the process died (the row was never updated), `failed`
  // a capture that did not go through last time. Capturing only on
  // `authorized` let a re-run of the other two mark the order captured and
  // post its sale with no money taken.
  const rowNotCaptured = !isImmediateCapture(loaded.items) && !!tp && tp.status !== 'captured'
  // The order itself is the record that the money was taken: `captured_at` is
  // written only after an approved capture. When it is set and the row
  // disagrees, the row was not saved (or a second capture, which Tilopay
  // refuses, marked it failed). Capturing again would turn a charged order
  // into a "capture failed" one, so the row is put right instead.
  const alreadyCharged = rowNotCaptured && !!loaded.order.captured_at
  const needsCapture = rowNotCaptured && !alreadyCharged
  // Whether the card row took an approved capture made by this run.
  let cardRowMarked = true
  if (tp && alreadyCharged) {
    await supabase.from('order_payments')
      .update({ status: 'captured', updated_at: nowIso() }).eq('id', tp.id)
    if (loaded.order.failure_code === 'capture_failed') {
      await setOrder(supabase, orderId, { failure_code: null, failure_detail: null })
    }
  }
  if (tp && needsCapture) {
    const cap = await timer.step('capture', () => captureTilopayPayment(orderNumber, tp.amount_cents))
    if (!cap.ok && cap.unanswered === 'not_sent') {
      // Tilopay could not be reached and nothing was asked of it: the hold is
      // as it was, so asking again is safe. The reason is noted on the order
      // WITHOUT a failure code, on purpose: the cron leaves `capture_failed`
      // to a person, and this order it should simply run again. A later
      // capture clears the note.
      await setOrder(supabase, orderId, {
        failure_detail: (
          'Tilopay could not be reached to capture the hold; nothing was asked of it. ' +
          `It is tried again automatically: ${JSON.stringify(cap.raw)}`
        ).slice(0, 500),
      })
      return ended({ ok: false, reason: 'capture_failed' })
    }
    if (!cap.ok && cap.unanswered === 'no_answer') {
      // Sent, and no answer came back: the card may have been charged. Never
      // sent again blind (Tilopay does not deduplicate), so this stops for a
      // person like any failed capture. The card row is left as it is:
      // nothing says the capture failed.
      await fail(
        supabase, orderId, 'capture_failed',
        'No answer from Tilopay to the capture, which may have gone through. ' +
        'Check the transaction in Tilopay before capturing again; if it is charged there, ' +
        `confirm it with "Ya está cobrado": ${JSON.stringify(cap.raw)}`
      )
      return ended({ ok: false, reason: 'capture_failed' })
    }
    if (!cap.ok) {
      await supabase.from('order_payments')
        .update({ status: 'failed', updated_at: nowIso() }).eq('id', tp.id)
      await fail(supabase, orderId, 'capture_failed', JSON.stringify(cap.raw).slice(0, 400))
      // Booking exists but money didn't land — admin queue resolves (retry
      // capture or cancel the appointment). Do NOT auto-cancel a real slot.
      return ended({ ok: false, reason: 'capture_failed' })
    }
    const { error: rowError } = await supabase.from('order_payments')
      .update({ status: 'captured', updated_at: nowIso() }).eq('id', tp.id)
    cardRowMarked = !rowError
  }
  if (!loaded.order.captured_at) {
    const marked = await setOrder(supabase, orderId, { status: 'captured', captured_at: nowIso(), failure_code: null, failure_detail: null })
    // A charge is written in two places, the card row and the order, and one
    // is enough for the next run (see above). With neither, nothing says the
    // hold was captured: the next run asks for the capture again, Tilopay
    // refuses a hold it has already captured, and a charged order then says
    // "capture failed". The callback is the nearest next run, right after its
    // answer to the buyer, so the run stops here, and says what a person will
    // need to know when that refusal shows up.
    if (!marked && !cardRowMarked) {
      console.error(
        `ALARM: order ${orderNumber} was charged (Tilopay approved the capture) and that could not be written ` +
        'on the order or on its card row. The next run will ask for the capture again and be refused, ' +
        'and the order will then say "capture failed" although it is charged: ' +
        `confirm it with "Ya está cobrado" in ${origin}/admin/pedidos.`
      )
      throw new Error(`order ${orderNumber} was charged and could not be marked as charged`)
    }
  }
  if (opts.stopOnceCharged) return ended({ ok: true }, 'charged')

  // ---- STEP 3: invoice, then post the sale carrying its CUFE ----
  //
  // Order matters. The preflight validates our totals against Mindbody's own
  // computation WITHOUT committing anything, so a mispriced order is caught
  // before a fiscal document exists. Only then do we emit the factura — and
  // the resulting CUFE + invoice number ride along in the Mindbody sale's
  // SalesNotes, so Mindbody ↔ efactura reconcile without leaving Mindbody.
  let invoiceError: string | null = null
  const posted = await timer.step('sale and invoice', async () => {
    const preflight = await preflightServiceSale(supabase, orderId, lookups)
    if (!preflight.ok) return false

    // The order is read here, not inside the invoice step. A read that was not
    // answered stops the run, as at every other step, and the next run
    // invoices the order. Inside the invoice step it counted as an invoice
    // that failed, which never holds the sale back: the sale was posted, the
    // order finished without its invoice, and nothing runs a finished order
    // again.
    const toInvoice = await loadOrder(supabase, orderId)

    // Invoicing never blocks the customer: on failure the order stays paid and
    // booked, and the efactura cron drains the queue (the sale still posts,
    // just without the CUFE in its note).
    let inv: EmitOutcome
    try {
      const { emitInvoiceForOrder } = await import('@/lib/efactura/emit')
      inv = await emitInvoiceForOrder(orderId, { supabase, loaded: toInvoice ?? undefined })
    } catch (e) {
      inv = { ok: false, error: e instanceof Error ? e.message : 'unknown' }
    }
    // The database did not answer inside the invoice step. That is not an
    // invoice that failed: the provider was asked for nothing, and nothing is
    // known about the order's documents. The run stops here like it does for
    // an order it could not read, and the next run invoices and sells.
    if (!inv.ok && inv.unanswered) throw new Error(inv.error)
    if (!inv.ok) invoiceError = inv.error

    const sold = await commitServiceSale(supabase, orderId, lookups)
    // Recorded after the sale, not before it: the sale's own write clears
    // whatever failure the order carried, and it took this one with it. A sale
    // that failed has recorded its own failure, and the next run invoices
    // again with it.
    if (sold && invoiceError !== null) await fail(supabase, orderId, 'invoice_failed', invoiceError)
    return sold
  })

  // ---- STEP 4: hand gift-card items to the gc_orders engine ----
  const gc = await timer.step('gift cards', () => handoffGiftCardItems(supabase, orderId, lookups))

  // One receipt for the whole purchase — the authorization, every card and its
  // links — once all cards exist. Never fails the order: the cron retries it.
  if (gc.allFulfilled) {
    try {
      await timer.step('receipt', async () => {
        const paid = await loadOrder(supabase, orderId)
        if (paid) await sendOrderReceipt(supabase, paid)
      })
    } catch (e) {
      console.error('order receipt failed (cron retries):', orderId, e)
    }
  }

  if (!posted) return ended({ ok: false, reason: 'posting_failed' })

  const final = (await loadOrder(supabase, orderId))!
  // Only claim "fulfilled" once every deliverable landed — a gift card that
  // failed to mint leaves the order outstanding for the cron and the admin queue.
  if (gc.allFulfilled &&
      (!final.order.booked_at || serviceItems(final).length === 0 || final.order.mindbody_sale_id)) {
    await setOrder(supabase, orderId, {
      status: 'fulfilled',
      fulfilled_at: final.order.status === 'fulfilled' ? undefined : nowIso(),
      // The sale is posted and every card is issued, so a failure an earlier
      // attempt left on the order is over: without this a finished order kept
      // saying "failed" in the admin list. The one thing that can still be
      // owed is the invoice, and only this run knows: when it failed just
      // now, what it recorded stays, so the list can offer to run it again.
      ...(invoiceError !== null ? {} : { failure_code: null, failure_detail: null }),
    })
  }
  return ended({ ok: true })
}

async function bookOrderServices(
  supabase: SupabaseClient,
  loaded: LoadedOrder,
  origin: string
): Promise<PipelineOutcome> {
  const { order } = loaded
  const services = serviceItems(loaded)
  const first = services[0]
  const startDateTime = first.appointment_start
  if (!startDateTime || !order.mindbody_client_id) {
    await fail(supabase, order.id, 'posting_failed', 'order missing appointment_start or client id')
    return { ok: false, reason: 'posting_failed' }
  }

  // The book route owns slot races (retry ×3 with alternative therapists),
  // the bookings row, and the WATI confirmation — reuse it wholesale. It
  // books for the client the body names only with the site's own credential,
  // which goes only to the site's own address (SITE_URL), as the reserve
  // route sends it: never to `origin`, which comes from the request's Host.
  const res = await fetch(`${SITE_URL}/api/mindbody/book`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...internalAuthHeaders() },
    body: JSON.stringify({
      clientId: Number(order.mindbody_client_id),
      locationId: order.location_id,
      services: services.map(s => ({
        sessionTypeId: s.mindbody_session_type_id,
        duration: s.duration_minutes ?? undefined,
        name: order.locale === 'en' && s.name_en ? s.name_en : s.name_es,
      })),
      staffId: first.staff_requested ? first.staff_id ?? undefined : undefined,
      staffRequested: !!first.staff_requested,
      // Panama local, no offset — same convention as the widget.
      startDateTime: (startDateTime.includes('+') || startDateTime.endsWith('Z'))
        ? new Date(startDateTime).toLocaleString('sv-SE', { timeZone: 'America/Panama' }).replace(' ', 'T')
        : startDateTime,
      notes: `Pagado en línea | Orden ${order.order_number}${order.promo_code ? ` | Código ${order.promo_code}` : ''}`,
      clientName: order.buyer_name,
      clientPhone: order.buyer_phone,
      totalDuration: services.reduce((s, x) => s + (x.duration_minutes ?? 0), 0) || undefined,
      subtotalBeforeTax: centsToDollars(order.total_cents - order.tax_cents),
      taxAmount: centsToDollars(order.tax_cents),
      totalWithTax: centsToDollars(order.total_cents),
    }),
  })
  const json = await res.json().catch(() => ({}))

  if (res.status === 409 && json?.timeUnavailable) {
    // Slot lost after retries → void the hold; nothing was ever charged.
    // Whatever the card row says short of `captured`: `pending` is an order
    // claimed just before the process died, and its hold is just as real.
    const tp = tilopayPayment(loaded)
    let notReleased: string | null = null
    if (tp && tp.status !== 'captured') {
      const v = await voidTilopayPayment(order.order_number, tp.amount_cents)
      await supabase.from('order_payments')
        .update({ status: v.ok ? 'voided' : 'failed', updated_at: nowIso() }).eq('id', tp.id)
      if (!v.ok) notReleased = JSON.stringify(v.raw).slice(0, 300)
    }
    // The code is `slot_lost_voided` either way (the only lost-slot code the
    // database accepts). Whether the hold is still on the card is on the card
    // row, which the admin list goes by (holdNotReleased) to count the order
    // and offer "Liberar retención". The detail keeps what Tilopay answered;
    // it says "at the time" because it stays after a later release.
    //
    // One write, not two: the admin list needs the status and the code
    // together, and with the code written apart and lost, an order was
    // cancelled with its hold still on the card and showed nowhere. When this
    // write is lost the order is as it was, and the next run finds the time
    // taken again.
    await setOrder(supabase, order.id, {
      status: 'cancelled',
      cancelled_at: nowIso(),
      failure_code: 'slot_lost_voided',
      failure_detail: (
        notReleased === null
          ? 'Slot no longer available after retries'
          : `Slot no longer available after retries. Tilopay did not release the hold at the time: ${notReleased}`
      ).slice(0, 500),
    })
    if (notReleased !== null) {
      // Nobody is looking at the admin list when this happens.
      console.error(
        `ALARM: order ${order.order_number} lost its slot and Tilopay did not release the hold on the card. ` +
        `Release it in ${origin}/admin/pedidos or in the Tilopay portal:`,
        notReleased
      )
    }
    return { ok: false, reason: 'slot_lost' }
  }
  if (!res.ok || !json?.success) {
    await fail(supabase, order.id, 'posting_failed', `book route ${res.status}: ${JSON.stringify(json).slice(0, 300)}`)
    return { ok: false, reason: 'posting_failed' }
  }

  const appointmentIds: number[] = (json.appointments ?? [])
    .map((a: { Id?: number }) => a?.Id)
    .filter((id: unknown): id is number => typeof id === 'number')
  // The book call chains all services consecutively under one visit — store
  // the full id list on the first service line.
  const { error: lineError } = await supabase.from('order_items')
    .update({ mindbody_appointment_ids: appointmentIds })
    .eq('id', serviceItems(loaded)[0].id)
  const marked = await setOrder(supabase, order.id, {
    status: 'booked',
    booked_at: nowIso(),
    notes: [loaded.order.notes, `Reserva ${json.confirmationNumber}`].filter(Boolean).join(' | '),
  })
  // The appointment exists now, whatever the database took. One of the two
  // writes is enough for the next run to know the order is booked (see step 1
  // of the run); the ids come back from the booking only this once.
  if (lineError) {
    const booked =
      `order ${order.order_number} was booked in Mindbody ` +
      `(${json.confirmationNumber}, appointment ${appointmentIds.join(', ')})`
    if (!marked) {
      // Nothing says the order is booked, so the next run books it again: a
      // second appointment, or the time found taken by this one and the order
      // cancelled as "slot lost". Not with the card charged: the run stops
      // here, before the capture.
      console.error(
        `ALARM: ${booked} and that could not be written on the order or on its line. ` +
        'Its hold was not captured. The next run will book it again: ' +
        `check the client's appointments in Mindbody and the order in ${origin}/admin/pedidos:`,
        lineError.message
      )
      throw new Error(`order ${order.order_number} was booked and that could not be written: ${lineError.message}`)
    }
    console.error(
      `ALARM: ${booked} and the appointment could not be written on its line. ` +
      'Its Mindbody sale will be posted without the appointment: attach it there by hand:',
      lineError.message
    )
  }
  return { ok: true }
}

interface ServiceCart {
  clientId: string
  locationId: number
  items: Array<{
    type: 'Service'
    metadataId: number
    quantity: number
    appointmentIds?: number[]
    discountAmount?: number
    salesNotes?: string
  }>
  payments: CheckoutPayment[]
  serviceTotalCents: number
}

/**
 * Build the Mindbody cart for an order's service lines. `invoiceNote` is
 * appended to the first line's SalesNotes so the fiscal reference lands on the
 * sale — Mindbody stores it and returns it as `Notes` on the purchased item.
 */
async function buildServiceCart(
  loaded: LoadedOrder,
  lookups: PurchaseLookups,
  invoiceNote?: string
): Promise<ServiceCart | null> {
  const { order } = loaded
  const services = serviceItems(loaded)
  if (services.length === 0 || !order.mindbody_client_id) return null

  const serviceTotalCents = services.reduce((s, i) => s + i.total_cents, 0)
  const gcPays = giftCardPayments(loaded)
  const gcTenderCents = gcPays.reduce((s, p) => s + p.amount_cents, 0)
  const customCents = serviceTotalCents - gcTenderCents
  const tp = tilopayPayment(loaded)

  const appointmentIds = services.flatMap(s => s.mindbody_appointment_ids ?? [])
  const note = [
    `Orden ${order.order_number}`,
    invoiceNote,
    tp?.tilopay_tpt ? `Tilopay ${tp.tilopay_tpt}` : null,
  ].filter(Boolean).join(' | ').slice(0, 500)

  const items = services.map((s, idx) => ({
    type: 'Service' as const,
    metadataId: s.mindbody_pricing_option_id!,
    quantity: s.quantity,
    // All appointments settle on the first line (booked as one chain).
    appointmentIds: idx === 0 ? appointmentIds : undefined,
    discountAmount: s.discount_cents ? centsToDollars(s.discount_cents) : undefined,
    salesNotes: idx === 0 ? note : undefined,
  }))
  if (items.some(i => !i.metadataId)) return null

  const payments: CheckoutPayment[] = []
  for (const p of gcPays) {
    if (p.gc_barcode && p.amount_cents > 0) {
      payments.push({ type: 'GiftCard', cardNumber: p.gc_barcode, amount: centsToDollars(p.amount_cents) })
    }
  }
  if (customCents > 0) {
    const { paymentInfo } = await resolvePaymentInfo(tp?.tilopay_method ?? null, customCents, lookups)
    payments.push({
      type: 'Custom',
      customPaymentMethodId: paymentInfo.Metadata!.Id as number,
      amount: centsToDollars(customCents),
    })
  }

  return { clientId: order.mindbody_client_id, locationId: order.location_id, items, payments, serviceTotalCents }
}

/**
 * Validate the cart against Mindbody's own totals WITHOUT committing (Test:true).
 * Runs before invoicing so a price/tax mismatch never produces a fiscal
 * document for a sale we can't post.
 */
async function preflightServiceSale(
  supabase: SupabaseClient,
  orderId: string,
  lookups: PurchaseLookups
): Promise<{ ok: boolean }> {
  const loaded = (await loadOrder(supabase, orderId))!
  const { order } = loaded
  if (serviceItems(loaded).length === 0 || order.mindbody_sale_id) return { ok: true }

  try {
    const cart = await buildServiceCart(loaded, lookups)
    if (!cart) {
      await fail(supabase, orderId, 'posting_failed', 'missing pricing option or client id on a service line')
      return { ok: false }
    }
    const preflight = await checkoutShoppingCart({
      clientId: cart.clientId,
      locationId: cart.locationId,
      items: cart.items,
      payments: cart.payments,
      test: true,
    })
    const grandCents = Math.round((preflight.GrandTotal ?? 0) * 100)
    if (grandCents !== cart.serviceTotalCents) {
      await setOrder(supabase, orderId, { mindbody_grand_total_cents: grandCents })
      await fail(supabase, orderId, 'posting_failed',
        `total mismatch: Mindbody ${grandCents}¢ vs order ${cart.serviceTotalCents}¢ — check prices/discounts`)
      return { ok: false }
    }
    await setOrder(supabase, orderId, { mindbody_grand_total_cents: grandCents })
    return { ok: true }
  } catch (e) {
    await fail(supabase, orderId, 'posting_failed', e instanceof Error ? e.message : 'unknown')
    return { ok: false }
  }
}

/** Commit the service sale, carrying the invoice reference in SalesNotes. */
async function commitServiceSale(
  supabase: SupabaseClient,
  orderId: string,
  lookups: PurchaseLookups
): Promise<boolean> {
  const loaded = (await loadOrder(supabase, orderId))!
  const { order } = loaded
  if (serviceItems(loaded).length === 0 || order.mindbody_sale_id) return true

  try {
    // Verify-on-timeout: if a previous attempt died mid-flight, look for a
    // committed sale before trying again (checkout has no dedup). Sales since
    // the day of the charge AT THE SPA: taking the date from the UTC timestamp
    // started the search a day late for every order charged after 7 pm, so
    // the sale it was looking for was never in the answer and was posted twice.
    if (order.posting_attempts > 0 && order.captured_at) {
      const serviceTotalCents = serviceItems(loaded).reduce((s, i) => s + i.total_cents, 0)
      const sales = await getRecentSales({ startSaleDateTime: spaLocalDate(order.captured_at) })
      const match = sales.find(s =>
        String(s.ClientId ?? '') === String(order.mindbody_client_id ?? '') &&
        Math.round(((s.Payments ?? []).reduce((sum, p) => sum + (p.Amount ?? 0), 0)) * 100) === serviceTotalCents
      )
      if (match) {
        await setOrder(supabase, orderId, {
          status: 'posted', posted_at: nowIso(), mindbody_sale_id: match.Id,
          failure_code: null, failure_detail: null,
        })
        return true
      }
    }

    // Counted BEFORE the sale is posted: the count is what makes the next run
    // look for this sale (above) should its number not be saved. A sale posted
    // with no count and no number is posted again by the next run, so an
    // attempt that could not be counted is not made.
    const { error: countError } = await supabase.from('orders')
      .update({ posting_attempts: order.posting_attempts + 1, updated_at: nowIso() })
      .eq('id', orderId)
    if (countError) throw new Error(`sale not posted, the attempt could not be counted on the order: ${countError.message}`)

    // Fiscal reference for the accountant: readable back as PurchasedItems[].Notes.
    const { data: inv } = await supabase
      .from('electronic_invoices')
      .select('numero_documento, cufe')
      .eq('order_id', orderId)
      .eq('status', 'authorized')
      .eq('doc_type', '01')
      .maybeSingle()
    const invoiceNote = inv?.cufe
      ? `Factura ${inv.numero_documento ?? ''} | CUFE ${inv.cufe}`.replace(/\s+\|/, ' |')
      : undefined

    const cart = await buildServiceCart(loaded, lookups, invoiceNote)
    if (!cart) {
      await fail(supabase, orderId, 'posting_failed', 'missing pricing option or client id on a service line')
      return false
    }

    const result = await checkoutShoppingCart({
      clientId: cart.clientId,
      locationId: cart.locationId,
      items: cart.items,
      payments: cart.payments,
      test: false,
    })
    await setOrder(supabase, orderId, {
      status: 'posted',
      posted_at: nowIso(),
      mindbody_sale_id: result.SaleId ?? null,
      failure_code: null,
      failure_detail: null,
    })
    for (const p of giftCardPayments(loaded)) {
      await supabase.from('order_payments')
        .update({ status: 'redeemed', updated_at: nowIso() }).eq('id', p.id)
    }
    return true
  } catch (e) {
    await fail(supabase, orderId, 'posting_failed', e instanceof Error ? e.message : 'unknown')
    return false
  }
}

/**
 * One gc_orders row per gift-card item, marked paid, then the existing engine
 * fulfills it (serial, Mindbody registration, delivery, bonus). Idempotent via
 * the derived order_number `MO-xxx-G<n>`.
 */
async function handoffGiftCardItems(
  supabase: SupabaseClient,
  orderId: string,
  lookups: PurchaseLookups
): Promise<{ allFulfilled: boolean }> {
  const loaded = (await loadOrder(supabase, orderId))!
  const gcs = giftCardItems(loaded)
  if (gcs.length === 0) return { allFulfilled: true }
  const { order } = loaded
  const tp = tilopayPayment(loaded)
  const hasServices = serviceItems(loaded).length > 0
  let allFulfilled = true

  // Catalogue rows once (kind + treatment names for the child row).
  const catalogIds = [...new Set(gcs.map(g => g.gc_catalog_item_id).filter((x): x is string => !!x))]
  const catalog = new Map<string, { id: string; kind: 'monetary' | 'experience' }>()
  if (catalogIds.length > 0) {
    const { data: rows, error: catErr } = await supabase
      .from('gc_catalog_items').select('id, kind').in('id', catalogIds)
    if (catErr) {
      // Transient error != missing row: minting now would send an experience
      // card as monetary, irreversibly. Leave un-fulfilled; the cron retries.
      await fail(supabase, orderId, 'posting_failed', `gift card catalogue lookup failed: ${catErr.message}`)
      return { allFulfilled: false }
    }
    for (const r of rows ?? []) catalog.set(r.id, r)
  }

  for (let n = 0; n < gcs.length; n++) {
    const item = gcs[n]
    const childNumber = `${order.order_number}-G${n + 1}`
    const { data: existing } = await supabase
      .from('gc_orders').select('id, status').eq('order_number', childNumber).maybeSingle()
    let childId = existing?.id as string | undefined

    if (!childId) {
      const cat = item.gc_catalog_item_id ? catalog.get(item.gc_catalog_item_id) : undefined
      // A treatment card has no catalogue item, so only a line that names one can miss it.
      if (item.gc_catalog_item_id && !cat) console.error('handoff: catalog row missing', item.gc_catalog_item_id)
      const row = giftCardChildRow({
        orderNumber: order.order_number,
        index: n,
        order: {
          buyer_name: order.buyer_name,
          buyer_email: order.buyer_email ?? '',
          buyer_phone: order.buyer_phone,
          locale: order.locale,
          location_id: order.location_id,
          hasServices,
        },
        item: {
          gc_catalog_item_id: item.gc_catalog_item_id,
          name_es: item.name_es,
          total_cents: item.total_cents,
          tax_cents: item.tax_cents,
          gc_recipient_name: item.gc_recipient_name,
          gc_recipient_email: item.gc_recipient_email,
          gc_recipient_phone: item.gc_recipient_phone ?? null,
          gc_delivery_method: item.gc_delivery_method ?? null,
          gc_message: item.gc_message,
          gc_delivery_date: item.gc_delivery_date,
          gc_design_slug: item.gc_design_slug ?? null,
          gc_face_value_cents: item.gc_face_value_cents ?? null,
          gc_treatment_names: item.gc_treatment_names ?? null,
          gc_promotion_id: item.gc_promotion_id ?? null,
          gc_promotion_name: item.gc_promotion_name ?? null,
          gc_pickup_config_id: item.gc_pickup_config_id ?? null,
          gc_from_name: item.gc_from_name ?? null,
        },
        catalog: cat ? { kind: cat.kind } : undefined,
        payment: { tilopay_tpt: tp?.tilopay_tpt ?? null, tilopay_method: tp?.tilopay_method ?? null },
        nowIso: order.captured_at ?? nowIso(),
      })
      const { data: inserted, error } = await supabase
        .from('gc_orders')
        .insert(row)
        .select('id')
        .single()
      if (error || !inserted) {
        console.error(`gc child ${childNumber} insert failed:`, error)
        await fail(supabase, orderId, 'posting_failed', `gc child insert failed: ${error?.message}`)
        allFulfilled = false
        continue
      }
      childId = inserted.id
    }

    if (existing?.status !== 'fulfilled') {
      try {
        await fulfillOrder(childId!, lookups)
      } catch (e) {
        // Non-fatal for the customer: the giftcard-orders cron retries
        // paid-but-unfulfilled rows. The order stays un-fulfilled so the
        // admin queue still shows it as outstanding.
        allFulfilled = false
        await fail(supabase, orderId, 'posting_failed',
          `gift card ${childNumber}: ${e instanceof Error ? e.message : 'unknown'}`)
        console.error(`gc child ${childNumber} fulfillment failed (cron retries):`, e)
      }
    }
  }
  return { allFulfilled }
}

/** Pre-payment gift-card tender check: live balances, cap at requested amounts. */
export async function verifyGiftCardTenders(
  redemptions: Array<{ barcode: string; amountCents: number }>
): Promise<{ ok: true } | { ok: false; barcode: string; balanceCents: number }> {
  for (const r of redemptions) {
    const bal = await getGiftCardBalance(r.barcode)
    const balanceCents = Math.round((bal?.RemainingBalance ?? 0) * 100)
    if (balanceCents < r.amountCents) {
      return { ok: false, barcode: r.barcode, balanceCents }
    }
  }
  return { ok: true }
}

export { tenderNameFor }
