// Applies Tilopay's own answer about a payment (see payments/reconcile.ts) to
// the two kinds of order that wait for one: a bag order (`orders`, status
// totals_verified with a pending tilopay row) and a standalone gift-card order
// (`gc_orders`, status pending).
//
// Every write is guarded by the status it expects, so the browser redirect and
// this code can race freely: exactly one of them takes the order.
//
// "Staff were told" is written on the order itself, in a text column that is
// empty for any order still waiting for payment: orders.failure_detail and
// gc_orders.fulfillment_error. It shows in the admin order detail, and needs no
// migration.

import type { SupabaseClient } from '@supabase/supabase-js'
import { loadOrder } from './pipeline'
import { isImmediateCapture } from './giftCardItems'
import {
  reconcilePendingPayment,
  type MethodHint,
  type PendingPayment,
  type ReconcileDeps,
  type ReconcileOutcome,
} from '@/lib/payments/reconcile'

/** Younger than this the buyer is probably still typing the card. */
export const RECOVERY_MIN_AGE_MS = 4 * 60 * 1000
/** Asked on every cron run up to this age; after it, once more just before the order expires. */
export const RECOVERY_MAX_AGE_MS = 2 * 60 * 60 * 1000
/** Pause between seeing an approval and taking the order: a redirect lands within seconds of it. */
export const RECOVERY_GRACE_MS = 20 * 1000
/** A rejected redirect may trigger one Tilopay lookup per order this often. */
export const CALLBACK_CHECK_INTERVAL_MS = 30 * 1000

export interface RecoveryServices extends ReconcileDeps {
  /** Runs the paid-order pipeline for a bag order. */
  runPipeline(orderId: string): Promise<unknown>
  /** Issues the card of a standalone gift-card order. */
  fulfill(gcOrderId: string): Promise<void>
  /** Mindbody tender for a stored method string. */
  tenderFor(method: string | null): string
  /** Public origin of the site, for the links in the notice. */
  siteUrl: string
  now(): Date
}

export type RecoveryOutcome = ReconcileOutcome | { result: 'skipped' }

export interface RecoveryOptions {
  graceMs?: number
  hint?: MethodHint
}

/**
 * Ask Tilopay about one bag order and act on the answer. Skips (without a
 * call to Tilopay) anything that is not waiting for a card payment.
 *
 * Throws when the order could not be read: "skipped" is an answer about an
 * order the database described, and on the last look before an order expires
 * it lets the order expire. The caller stops there with the order as it was,
 * and the next cron run asks again.
 */
export async function recoverOrderPayment(
  supabase: SupabaseClient,
  orderId: string,
  svc: RecoveryServices,
  opts: RecoveryOptions = {}
): Promise<RecoveryOutcome> {
  // The pipeline's own loader: it throws when the order, its items or its payments were not answered.
  const loaded = await loadOrder(supabase, orderId)
  const tp = loaded?.payments.find((p) => p.kind === 'tilopay')
  if (!loaded || !tp || loaded.order.status !== 'totals_verified' || tp.status !== 'pending') {
    return { result: 'skipped' }
  }
  const { order } = loaded
  let alertDetail: string | null = null

  const payment: PendingPayment = {
    orderNumber: order.order_number,
    amountCents: tp.amount_cents,
    immediateCapture: isImmediateCapture(loaded.items),
    buyer: { name: order.buyer_name, email: order.buyer_email, phone: order.buyer_phone },
    adminUrl: `${svc.siteUrl}/admin/pedidos`,
    assumedTender: svc.tenderFor,

    // Only reached for a gift-card-only order (capture:1): the money is already
    // taken, so the order goes straight to `captured`, as in the redirect.
    async claimPaid(tx, method) {
      const now = svc.now().toISOString()
      const { data: claimed, error } = await supabase
        .from('orders')
        .update({ status: 'captured', authorized_at: now, captured_at: now, updated_at: now })
        .eq('id', order.id)
        .eq('status', 'totals_verified')
        .select('id')
      // No row changed is "something else took the order". A write that was not
      // answered changes none either and is not that: Tilopay has the money, and
      // on the last look "taken elsewhere" let the order expire with no alarm.
      if (error) throw new Error(`order ${order.id} could not be marked as paid: ${error.message}`)
      if (!claimed || claimed.length === 0) return false
      await supabase
        .from('order_payments')
        .update({ status: 'captured', tilopay_tpt: tx.id, tilopay_auth: tx.auth, tilopay_method: method, updated_at: now })
        .eq('id', tp.id)
      return true
    },

    async finish() {
      await svc.runPipeline(order.id)
      const { data } = await supabase.from('orders').select('status').eq('id', order.id).single()
      return data?.status === 'fulfilled'
    },

    async claimAlert(detail) {
      const { data } = await supabase
        .from('orders')
        .update({ failure_detail: detail, updated_at: svc.now().toISOString() })
        .eq('id', order.id)
        .eq('status', 'totals_verified')
        .is('failure_detail', null)
        .select('id')
      const won = !!data && data.length > 0
      if (won) alertDetail = detail
      return won
    },

    async releaseAlert() {
      if (!alertDetail) return
      await supabase
        .from('orders')
        .update({ failure_detail: null })
        .eq('id', order.id)
        .eq('status', 'totals_verified')
        .eq('failure_detail', alertDetail)
    },
  }
  return reconcilePendingPayment(payment, svc, opts)
}

interface GcOrderRow {
  id: string
  order_number: string
  status: string
  total_cents: number
  buyer_name: string | null
  buyer_email: string | null
  buyer_phone: string | null
}

/**
 * The same for an order of the standalone gift-card shop.
 *
 * Throws when the order could not be read, for the same reason: "skipped" is
 * an answer about an order the database described, and on the last look
 * before an order is abandoned it lets the order be abandoned.
 */
export async function recoverGiftCardOrderPayment(
  supabase: SupabaseClient,
  gcOrderId: string,
  svc: RecoveryServices,
  opts: RecoveryOptions = {}
): Promise<RecoveryOutcome> {
  // maybeSingle, not single: "no such order" is then an answer with no row and
  // no error, which an error can be told from.
  const { data, error } = await supabase
    .from('gc_orders')
    .select('id, order_number, status, total_cents, buyer_name, buyer_email, buyer_phone')
    .eq('id', gcOrderId)
    .maybeSingle()
  if (error) throw new Error(`gift card order ${gcOrderId} could not be read: ${error.message}`)
  const row = data as GcOrderRow | null
  if (!row || row.status !== 'pending') return { result: 'skipped' }
  let alertDetail: string | null = null

  const payment: PendingPayment = {
    orderNumber: row.order_number,
    amountCents: row.total_cents,
    immediateCapture: true, // the shop only sells gift cards, charged with capture:1
    buyer: { name: row.buyer_name, email: row.buyer_email, phone: row.buyer_phone },
    adminUrl: `${svc.siteUrl}/admin/giftcards/orders`,
    assumedTender: svc.tenderFor,

    async claimPaid(tx, method) {
      const now = svc.now().toISOString()
      const { data: claimed, error } = await supabase
        .from('gc_orders')
        .update({
          status: 'paid',
          paid_at: now,
          tilopay_tpt: tx.id,
          tilopay_auth: tx.auth,
          tilopay_response_code: tx.code,
          tilopay_description: tx.description.slice(0, 300) || null,
          tilopay_method: method,
          updated_at: now,
        })
        .eq('id', row.id)
        .eq('status', 'pending')
        .select('id')
      // As for a bag order: no row changed is "something else took the order",
      // and a write that was not answered is not that. Tilopay has the money,
      // and on the last look "taken elsewhere" let the order be abandoned.
      if (error) throw new Error(`gift card order ${row.id} could not be marked as paid: ${error.message}`)
      return !!claimed && claimed.length > 0
    },

    async finish() {
      try {
        await svc.fulfill(row.id)
      } catch (e) {
        // Same as the redirect: the paid state is never lost, the gift card cron completes it.
        await supabase
          .from('gc_orders')
          .update({ fulfillment_error: (e instanceof Error ? e.message : 'unknown').slice(0, 500) })
          .eq('id', row.id)
        return false
      }
      const { data: after } = await supabase.from('gc_orders').select('status').eq('id', row.id).single()
      return after?.status === 'fulfilled'
    },

    async claimAlert(detail) {
      const { data: marked, error } = await supabase
        .from('gc_orders')
        .update({ fulfillment_error: detail, updated_at: svc.now().toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending')
        .is('fulfillment_error', null)
        .select('id')
      // No row changed is "staff were told already". A write that was not
      // answered is not that: nobody was told, and the gift card cron raises
      // no alarm of its own when it abandons the order after its last look.
      if (error) throw new Error(`gift card order ${row.id} could not be marked as reported to staff: ${error.message}`)
      const won = !!marked && marked.length > 0
      if (won) alertDetail = detail
      return won
    },

    async releaseAlert() {
      if (!alertDetail) return
      await supabase
        .from('gc_orders')
        .update({ fulfillment_error: null })
        .eq('id', row.id)
        .eq('status', 'pending')
        .eq('fulfillment_error', alertDetail)
    },
  }
  return reconcilePendingPayment(payment, svc, opts)
}

const windowFor = (now: Date) => ({
  newest: new Date(now.getTime() - RECOVERY_MIN_AGE_MS).toISOString(),
  oldest: new Date(now.getTime() - RECOVERY_MAX_AGE_MS).toISOString(),
})

/**
 * Bag orders worth asking Tilopay about on this cron run: unpaid, sent to
 * Tilopay (pending card row), not yet alerted, 4 minutes to 2 hours old.
 * Newest first, so a pile of stale checkouts cannot hold back a fresh one.
 *
 * Throws when the orders (or their card payments) were not answered: that is
 * not "no order is waiting", and the cron logs the pass as one that failed.
 */
export async function pendingOrderIds(supabase: SupabaseClient, now: Date, limit = 25): Promise<string[]> {
  const { newest, oldest } = windowFor(now)
  const { data: orders, error } = await supabase
    .from('orders')
    .select('id')
    .eq('status', 'totals_verified')
    .is('failure_detail', null)
    .lt('created_at', newest)
    .gte('created_at', oldest)
    .order('created_at', { ascending: false })
    .limit(limit * 4)
  if (error) throw new Error(`the orders waiting for a card payment could not be read: ${error.message}`)
  const ids = (orders ?? []).map((o) => o.id as string)
  if (ids.length === 0) return []
  return (await withPendingCardPayment(supabase, ids)).slice(0, limit)
}

/**
 * Of these orders, the ones whose card payment is still open at Tilopay — in the order given.
 *
 * Throws when the payments were not answered: "none of them" is what lets the
 * cron expire a day-old order without asking Tilopay about it.
 */
export async function withPendingCardPayment(supabase: SupabaseClient, orderIds: string[]): Promise<string[]> {
  if (orderIds.length === 0) return []
  const { data: rows, error } = await supabase
    .from('order_payments')
    .select('order_id')
    .eq('kind', 'tilopay')
    .eq('status', 'pending')
    .in('order_id', orderIds)
  if (error) throw new Error(`the open card payments of ${orderIds.length} order(s) could not be read: ${error.message}`)
  const open = new Set((rows ?? []).map((r) => r.order_id as string))
  return orderIds.filter((id) => open.has(id))
}

/**
 * Standalone gift-card orders worth asking about (bag children are created already paid).
 *
 * Throws when the orders were not answered: that is not "no order is
 * waiting", and the cron logs the pass as one that failed.
 */
export async function pendingGiftCardOrderIds(supabase: SupabaseClient, now: Date, limit = 25): Promise<string[]> {
  const { newest, oldest } = windowFor(now)
  const { data, error } = await supabase
    .from('gc_orders')
    .select('id')
    .eq('status', 'pending')
    .is('fulfillment_error', null)
    .lt('created_at', newest)
    .gte('created_at', oldest)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`the gift card orders waiting for a card payment could not be read: ${error.message}`)
  return (data ?? []).map((o) => o.id as string)
}

/**
 * Rate limit for the public redirect URL: a rejected redirect that claims an
 * approval may cause one Tilopay lookup per order every 30 seconds, however
 * often the URL is called. Uses updated_at, which nothing else touches while
 * an order waits for payment.
 *
 * The first check always goes through: an order nobody has touched since it
 * was placed still has updated_at equal to created_at (both are the insert's
 * now()), whatever its age. Counting the 30 seconds from the order's placing
 * turned away every buyer back from paying sooner than that (MO-000473 on
 * 12 Dec 2026, back after 23 s). One update decides, so two redirects at the
 * same moment still make one lookup.
 *
 * @param createdAt the order's created_at exactly as the database gave it
 */
export async function claimCallbackCheck(
  supabase: SupabaseClient,
  table: 'orders' | 'gc_orders',
  id: string,
  pendingStatus: string,
  now: Date,
  createdAt: string | null | undefined
): Promise<boolean> {
  const since = new Date(now.getTime() - CALLBACK_CHECK_INTERVAL_MS).toISOString()
  const due = createdAt ? `updated_at.lt.${since},updated_at.eq.${createdAt}` : `updated_at.lt.${since}`
  const { data } = await supabase
    .from(table)
    .update({ updated_at: now.toISOString() })
    .eq('id', id)
    .eq('status', pendingStatus)
    .or(due)
    .select('id')
  return !!data && data.length > 0
}

export interface RecoveryTally {
  checked: number
  /** Orders taken over from a lost redirect (completed, or taken and still in process). */
  recovered: number
  /** Approved at Tilopay, left for a person. */
  needReview: number
  /** Tilopay could not be asked, or the order threw. */
  failed: number
  outcomes: Record<string, RecoveryOutcome>
  /**
   * Orders whose check threw (the order could not be read, for one). Nothing
   * was learned about them: not "not paid", and not "Tilopay has no answer".
   */
  threw: string[]
}

/**
 * One cron pass over a list of orders. Stops early when Tilopay is plainly
 * down (two failures in a row) or the time budget is spent, so a bad day at
 * Tilopay cannot eat the whole cron run; whatever is left is asked next run.
 */
export async function recoverPendingPayments(
  ids: string[],
  recoverOne: (id: string) => Promise<RecoveryOutcome>,
  opts: { budgetMs?: number; clock?: () => number } = {}
): Promise<RecoveryTally> {
  const clock = opts.clock ?? Date.now
  const deadline = clock() + (opts.budgetMs ?? 120_000)
  const tally: RecoveryTally = { checked: 0, recovered: 0, needReview: 0, failed: 0, outcomes: {}, threw: [] }
  let failuresInARow = 0

  for (const id of ids) {
    if (failuresInARow >= 2 || clock() >= deadline) break
    tally.checked++
    let outcome: RecoveryOutcome
    try {
      outcome = await recoverOne(id)
    } catch (e) {
      console.error('payment recovery: order failed', id, e)
      tally.failed++
      tally.threw.push(id)
      // A broken order is not a sign that Tilopay is down.
      continue
    }
    tally.outcomes[id] = outcome
    if (outcome.result === 'unknown') {
      tally.failed++
      failuresInARow++
      console.error('payment recovery: Tilopay could not be asked about', id, outcome.error)
      continue
    }
    failuresInARow = 0
    if (outcome.result === 'completed' || outcome.result === 'processing') tally.recovered++
    if (outcome.result === 'review') tally.needReview++
  }
  return tally
}
