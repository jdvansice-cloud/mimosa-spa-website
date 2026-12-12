import { NextRequest, NextResponse } from 'next/server'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { verifyTilopayHash } from '@/lib/payments/tilopay'
import { namesTakenPayment, signedForTilopayRecord } from '@/lib/payments/tilopayReturn'
import { fulfillOrder } from '@/lib/giftshop/fulfillment'
import { SITE_URL } from '@/lib/nav'
import { signOrderNumber as sig } from '@/lib/giftshop/sign'
import { claimCallbackCheck, recoverGiftCardOrderPayment } from '@/lib/orders/paymentRecovery'
import { recoveryServices } from '@/lib/orders/paymentRecoveryServices'

type OrderRow = {
  id: string
  order_number: string
  status: string
  total_cents: number
  buyer_email: string
  locale: string
  /** The payment the order took, once it has one. */
  tilopay_tpt: string | null
  tilopay_auth: string | null
  /** As the database gave it: the first Tilopay check goes through at any age (claimCallbackCheck). */
  created_at: string
}

/** Postgres: "invalid input syntax for type uuid". */
const NOT_A_UUID = '22P02'

/**
 * One read of the order: its row, null when the database answers that there is
 * no such order, or why the read was not answered. Supabase answers
 * `{ data, error }` instead of throwing, and a read that was not answered is
 * not "no such order". maybeSingle, not single: no row is then an answer with
 * no error, which an error can be told from.
 */
async function readOrder(
  supabase: ReturnType<typeof giftshopAdminClient>,
  column: 'id' | 'order_number',
  value: string
): Promise<{ row: OrderRow | null; notAnswered: string | null }> {
  try {
    const { data, error } = await supabase
      .from('gc_orders')
      .select('id, order_number, status, total_cents, buyer_email, locale, tilopay_tpt, tilopay_auth, created_at')
      .eq(column, value)
      .maybeSingle()
    // Asked for by something that is not an id at all (a mangled link): the
    // database says so with an error, and that is an answer. No order has it.
    if (error && !(column === 'id' && error.code === NOT_A_UUID)) return { row: null, notAnswered: error.message }
    return { row: data, notAnswered: null }
  } catch (e) {
    return { row: null, notAnswered: e instanceof Error ? e.message : String(e) }
  }
}

// GET /api/giftcards/checkout/callback — Tilopay browser redirect.
// Hash-verified, idempotent: refreshes and double-hits are safe.
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams
  const supabase = giftshopAdminClient()

  // Locate the order (returnData carries our order id; `order` carries order_number).
  // A read by id that was not answered still leaves the look-up by number to
  // find the order.
  let orderRow: OrderRow | null = null
  const notAnswered: string[] = []
  const returnData = q.get('returnData')
  const orderId = returnData ? Buffer.from(returnData, 'base64url').toString('utf8') : null
  if (orderId) {
    const byId = await readOrder(supabase, 'id', orderId)
    orderRow = byId.row
    if (byId.notAnswered) notAnswered.push(byId.notAnswered)
  }
  const orderNumber = q.get('order')
  if (!orderRow && orderNumber) {
    const byNumber = await readOrder(supabase, 'order_number', orderNumber)
    orderRow = byNumber.row
    if (byNumber.notAnswered) notAnswered.push(byNumber.notAnswered)
  }
  if (!orderRow && notAnswered.length > 0) {
    // The database did not answer for the order, which is not an order that
    // does not exist, and the buyer may have just paid: "we could not find the
    // order" would tell them nothing true. Nothing is done on an order nobody
    // could read: it is left as it was, and the gift card cron asks Tilopay
    // about it and finishes it. The redirect cannot be checked without the
    // order either, so what it claims only picks between two fixed pages, as
    // for a signature that does not validate: "we are verifying your payment,
    // do not pay again", or "we could not verify it". Neither shows anything
    // about the order, and the language is not known.
    console.error(
      'Tilopay callback: the order could not be read, nothing was done (the cron asks Tilopay):',
      orderNumber ?? orderId, '-', notAnswered.join('; ')
    )
    const page = q.get('code') === '1' ? 'verifying' : 'invalid'
    return NextResponse.redirect(`${SITE_URL}/es/giftcards/error?reason=${page}`, 303)
  }
  if (!orderRow) {
    return NextResponse.redirect(`${SITE_URL}/es/giftcards/error?reason=notfound`, 303)
  }

  const locale = orderRow.locale === 'en' ? 'en' : 'es'
  const errorUrl = (reason: string) =>
    `${SITE_URL}/${locale}/giftcards/error?o=${orderRow!.order_number}&reason=${reason}`
  const graciasUrl = `${SITE_URL}/${locale}/giftcards/gracias?o=${orderRow.order_number}&k=${sig(orderRow.order_number)}`

  // Validate the OrderHash before trusting anything, including the "already
  // resolved" shortcut below: its signed thank-you link shows the card link, so
  // an order number alone must never earn it.
  const returned = {
    code: q.get('code'),
    description: q.get('description'),
    auth: q.get('auth'),
    order: q.get('order'),
    tpt: q.get('tpt'),
    crd: q.get('crd'),
    OrderHash: q.get('OrderHash'),
    orderNumber: orderRow.order_number,
    amountCents: orderRow.total_cents,
  }
  let valid = verifyTilopayHash({ ...returned, buyerEmail: orderRow.buyer_email })

  // Same rule as /api/checkout/callback: an unverified redirect changes
  // nothing by itself, but one that claims an approval is taken to Tilopay.
  const waiting = orderRow.status === 'pending'
  if (!valid && q.get('code') === '1') {
    const services = recoveryServices(request.nextUrl.origin)
    try {
      if (waiting) {
        // Rate-limited per order; the gift card cron asks again either way.
        if (await claimCallbackCheck(supabase, 'gc_orders', orderRow.id, 'pending', services.now(), orderRow.created_at)) {
          const record = await services.consult(orderRow.order_number)
          // Tilopay signs with the email it holds, which the buyer can change
          // on its page (payments/tilopayReturn.ts). A signature that
          // validates with that one is a verified redirect like any other.
          valid = signedForTilopayRecord(returned, record)
          if (!valid) {
            // Not verified: Tilopay's own answer decides, and the answer it
            // just gave is the one used.
            const outcome = await recoverGiftCardOrderPayment(
              supabase,
              orderRow.id,
              { ...services, consult: async () => record },
              {
                hint: {
                  tpt: q.get('tpt'),
                  selectedMethod: q.get('selected_method'),
                  crd: q.get('crd'),
                  brand: q.get('brand') ?? q.get('card_type'),
                  lastDigits: q.get('last-digits'),
                },
              }
            )
            console.error('Tilopay callback: Tilopay consulted for', orderRow.order_number, '→', outcome.result)
          }
        }
      } else if (namesTakenPayment(returned, { tpt: orderRow.tilopay_tpt, auth: orderRow.tilopay_auth })) {
        // The same link opened again once the order took its payment. Asked
        // only for a link that names the payment on record.
        valid = signedForTilopayRecord(returned, await services.consult(orderRow.order_number))
      }
    } catch (e) {
      console.error('Tilopay callback: payment check failed (the cron retries):', orderRow.order_number, e)
    }
    if (valid) {
      console.log(`Tilopay callback ${orderRow.order_number}: signed for the email Tilopay holds, not the order's; verified with it`)
    }
  }
  if (!valid) {
    console.error('Tilopay callback hash mismatch for', orderRow.order_number)
    const page = q.get('code') === '1' && waiting ? 'verifying' : 'invalid'
    return NextResponse.redirect(errorUrl(page), 303)
  }

  // Already resolved (refresh / duplicate hit) → just show the outcome.
  if (orderRow.status === 'paid' || orderRow.status === 'fulfilled') {
    return NextResponse.redirect(graciasUrl, 303)
  }
  if (orderRow.status === 'refunded') {
    return NextResponse.redirect(errorUrl('refunded'), 303)
  }

  const approved = q.get('code') === '1'
  const callbackRaw = Object.fromEntries(q.entries())

  if (approved) {
    // Idempotent claim: only one request flips pending → paid.
    const { data: claimed, error: claimError } = await supabase
      .from('gc_orders')
      .update({
        status: 'paid',
        paid_at: new Date().toISOString(),
        tilopay_tpt: q.get('tpt'),
        tilopay_auth: q.get('auth'),
        tilopay_response_code: q.get('code'),
        tilopay_description: q.get('description'),
        // Structured "<selected_method>|<crd>|<brand-ish>" — parsed by
        // tenderNameFor() to pick the Mindbody tender (Yappy Web / Visa/MC
        // Web / AMEX Web). Raw params are also kept in callback_raw.
        tilopay_method:
          [
            q.get('selected_method') ?? '',
            q.get('crd') ?? '',
            q.get('brand') ?? q.get('card_type') ?? '',
            q.get('last-digits') ?? '',
          ]
            .join('|')
            .slice(0, 160) || null,
        callback_raw: callbackRaw,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderRow.id)
      .eq('status', 'pending')
      .select('id')
    // A claim the database did not answer brings no row back, like a claim
    // another request won, but nothing took the order: no card is issued here.
    // The redirect is verified and approved, so the buyer still goes to the
    // thank-you page; the same link opened again claims the order, and the
    // cron's payment check takes it from Tilopay's own record. Said in the
    // log, so it is not passed over in silence.
    if (claimError) {
      console.error(
        `Tilopay callback: ${orderRow.order_number} could not be taken as paid, nothing was issued (the cron asks Tilopay):`,
        claimError.message
      )
    }

    if (claimed && claimed.length > 0) {
      // Fulfillment errors never lose the paid state — the cron completes it.
      try {
        await fulfillOrder(orderRow.id)
      } catch (e) {
        console.error('Inline fulfillment failed (cron will retry):', e)
        await supabase
          .from('gc_orders')
          .update({
            fulfillment_error: (e instanceof Error ? e.message : 'unknown').slice(0, 500),
          })
          .eq('id', orderRow.id)
      }
    }
    return NextResponse.redirect(graciasUrl, 303)
  }

  await supabase
    .from('gc_orders')
    .update({
      status: 'payment_failed',
      tilopay_response_code: q.get('code'),
      tilopay_description: q.get('description'),
      callback_raw: callbackRaw,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderRow.id)
    .eq('status', 'pending')

  return NextResponse.redirect(errorUrl('declined'), 303)
}
