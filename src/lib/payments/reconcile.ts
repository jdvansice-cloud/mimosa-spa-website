// Charged but unfinished: an order whose payment Tilopay approved while the
// site never heard about it (the buyer closed the browser before the redirect,
// or the redirect's signature was rejected). Instead of trusting a redirect,
// this asks Tilopay directly (/consult) and acts on its answer:
//
//   - a gift-card-only order, approved and captured for exactly the order
//     amount → finished the way the redirect would have finished it;
//   - anything else Tilopay approved → staff are told, once, and nothing is
//     done automatically;
//   - no approved payment → nothing.
//
// Staff only ever get an email about a payment Tilopay itself confirmed, so a
// forged redirect can neither spam them nor talk them into finishing an order
// nobody paid for.
//
// No I/O here beyond the injected `deps` and the order's own adapter.

import type { TilopayConsultResult, TilopayTransaction } from './tilopay'
import { usd } from '@/lib/money'
import { esc } from '@/lib/email/templates/giftcard'
import { paymentSummary } from '@/lib/giftshop/paymentSummary'

export type ReviewReason =
  | 'has_services'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'not_captured'
  | 'modified'

export type PaymentVerdict =
  | { kind: 'not_paid' }
  /** Safe to finish without a person. */
  | { kind: 'paid'; tx: TilopayTransaction }
  /** Tilopay approved something, but a person has to decide what happens next. */
  | { kind: 'review'; tx: TilopayTransaction; reason: ReviewReason }

const isPayment = (t: TilopayTransaction) => /^payment$/i.test(t.type)

/** What Tilopay's record of an order means for the order. */
export function judgeTilopayPayment(input: {
  orderNumber: string
  amountCents: number
  /** Gift-card-only order: charged with capture:1, nothing to book. */
  immediateCapture: boolean
  transactions: TilopayTransaction[]
}): PaymentVerdict {
  const { orderNumber, amountCents, immediateCapture } = input
  // Tilopay returns our number behind a merchant prefix ("XXXXXXXXX-MO-0003FD").
  const mine = input.transactions.filter(
    (t) => t.orderNumber === orderNumber || t.orderNumber.endsWith(`-${orderNumber}`)
  )
  // "1" is the only approval code; a payment that was started and abandoned has none.
  const approved = mine.filter((t) => t.code === '1')
  if (approved.length === 0) return { kind: 'not_paid' }

  const tx = approved.find(isPayment) ?? approved[0]
  const review = (reason: ReviewReason): PaymentVerdict => ({ kind: 'review', tx, reason })

  // More than the one charge (a refund, a reversal): someone already touched it.
  if (approved.length > 1 || !isPayment(tx)) return review('modified')
  if (tx.currency !== 'USD') return review('currency_mismatch')
  if (tx.amountCents !== amountCents) return review('amount_mismatch')
  // With a treatment the charge is only a hold and the slot was never booked.
  // Booking it now, minutes later, could double-book a buyer who already tried again.
  if (!immediateCapture) return review('has_services')
  if (!/^captur/i.test(tx.capture)) return review('not_captured')
  return { kind: 'paid', tx }
}

/** What the rejected redirect said about the payment method. Untrusted: used for the label only. */
export interface MethodHint {
  tpt?: string | null
  selectedMethod?: string | null
  crd?: string | null
  brand?: string | null
  lastDigits?: string | null
}

/**
 * The "<selected_method>|<crd>|<brand>|<last-digits>" string the redirect
 * normally stores (it picks the Mindbody tender and the receipt wording).
 * /consult rarely reports the card, so the redirect's own words are used when —
 * and only when — it names the transaction Tilopay confirmed. null = unknown.
 */
export function recoveredMethod(tx: TilopayTransaction, hint?: MethodHint): string | null {
  const h = hint && hint.tpt && hint.tpt === tx.id ? hint : {}
  const parts = [
    h.selectedMethod ?? '',
    tx.cardPrefix ?? h.crd ?? '',
    h.brand ?? '',
    tx.last4 ?? h.lastDigits ?? '',
  ].map((p) => p.replace(/\|/g, ' ').trim())
  return parts.some(Boolean) ? parts.join('|').slice(0, 160) : null
}

// ---- the notice to staff ----------------------------------------------------

export interface PaymentNotice {
  /** completed: the site finished the order. processing: taken, a later step failed and is retried. review: a person must act. */
  kind: 'completed' | 'processing' | 'review'
  reason?: ReviewReason
  orderNumber: string
  /** What the order expects to be paid by card. */
  amountCents: number
  tx: TilopayTransaction
  buyer: { name: string | null; email: string | null; phone: string | null }
  adminUrl: string
  /** Set when the method is unknown: the Mindbody tender the sale was registered under. */
  assumedTender?: string
}

function reasonLine(reason: ReviewReason | undefined, n: PaymentNotice): string {
  switch (reason) {
    case 'has_services':
      return 'El pedido incluye un tratamiento. Tilopay tiene el monto retenido (autorizado, sin cobrar) y la cita no quedó reservada. Si nadie lo cobra, Tilopay libera la retención por su cuenta en 5 a 7 días.'
    case 'amount_mismatch':
      return `Tilopay reporta ${n.tx.amountCents === null ? 'un monto que no se pudo leer' : usd(n.tx.amountCents)} y el pedido es por ${usd(n.amountCents)}.`
    case 'currency_mismatch':
      return `Tilopay reporta el pago en ${n.tx.currency || 'una moneda desconocida'} y el pedido es en USD.`
    case 'not_captured':
      return `Tilopay reporta el pago como aprobado pero no cobrado (captura: «${n.tx.capture || 'sin dato'}»).`
    case 'modified':
      return 'Tilopay reporta más de un movimiento aprobado para este pedido (por ejemplo un reembolso o una reversa).'
    default:
      return 'El pedido no se pudo completar automáticamente.'
  }
}

/** Short version of the reason, kept on the order itself. */
export function reviewDetail(tx: TilopayTransaction, reason: ReviewReason): string {
  const why: Record<ReviewReason, string> = {
    has_services: 'incluye un tratamiento y la cita no quedó reservada',
    amount_mismatch: 'el monto aprobado no es el del pedido',
    currency_mismatch: 'la moneda no es USD',
    not_captured: 'aprobado pero no cobrado',
    modified: 'tiene más de un movimiento aprobado',
  }
  return `Pago aprobado en Tilopay (transacción ${tx.id}) sin pedido completado: ${why[reason]}. Se avisó al equipo.`
}

/** Internal notice, in Spanish. Goes to the shop's notify address only. */
export function paymentNoticeEmail(n: PaymentNotice): { subject: string; html: string } {
  const facts = `${n.orderNumber}, ${usd(n.amountCents)}, transacción ${n.tx.id}`
  const subject =
    n.kind === 'completed'
      ? `Pedido completado tras verificar el pago en Tilopay: ${facts}`
      : n.kind === 'processing'
        ? `Pago aprobado en Tilopay, pedido en proceso: ${facts}`
        : `Pago aprobado en Tilopay sin pedido completado: ${facts}`

  const buyer = [n.buyer.name, n.buyer.email, n.buyer.phone ? `+${n.buyer.phone}` : null]
    .filter((x): x is string => !!x)
    .map(esc)
    .join(' · ')

  const lead =
    n.kind === 'completed'
      ? 'El comprador pagó, pero el sitio no recibió una confirmación válida de Tilopay (cerró la página antes de volver, o la confirmación no pudo validarse). El sitio verificó el pago directamente con Tilopay y completó el pedido: las gift cards fueron emitidas y el comprador recibe su recibo por correo.'
      : n.kind === 'processing'
        ? 'El comprador pagó, pero el sitio no recibió una confirmación válida de Tilopay. El sitio verificó el pago directamente con Tilopay y tomó el pedido, pero un paso posterior falló (por ejemplo, emitir la gift card).'
        : 'Tilopay aprobó este pago, pero el pedido no se completó en el sitio.'

  const next =
    n.kind === 'completed'
      ? 'No hay que hacer nada. Es posible que el comprador haya visto una página de error: si escribe, su compra está completa. Si pagó otra vez por lo mismo en un segundo pedido, reembolse uno de los dos.'
      : n.kind === 'processing'
        ? 'El sitio lo reintenta solo cada 10 minutos. Si en una hora no aparece como «Completada», revíselo.'
        : 'Qué hacer: confirme el cobro en el portal de Tilopay y luego complete el pedido o reembolse el pago. El sitio no hará nada más por su cuenta con este pedido.'

  const lines = [
    `<p><strong>${esc(lead)}</strong></p>`,
    `<p>Pedido: ${esc(n.orderNumber)}<br/>Monto: ${esc(usd(n.amountCents))}<br/>Transacción Tilopay: ${esc(n.tx.id)}${n.tx.auth ? ` · autorización ${esc(n.tx.auth)}` : ''}${buyer ? `<br/>Comprador: ${buyer}` : ''}</p>`,
    n.kind === 'review' ? `<p>Motivo: ${esc(reasonLine(n.reason, n))}</p>` : '',
    `<p>${esc(next)}</p>`,
    n.assumedTender
      ? `<p>Tilopay no informa con qué se pagó, así que la venta se registra en Mindbody como «${esc(n.assumedTender)}». Si fue con otro medio (Yappy, AMEX), corrija el medio de pago de esa venta en Mindbody.</p>`
      : '',
    /^test/i.test(n.tx.environment)
      ? '<p>Nota: la transacción se hizo con Tilopay en modo de prueba; no es un cobro real.</p>'
      : '',
    `<p><a href="${esc(n.adminUrl)}">Ver pedidos en el panel</a></p>`,
  ]
  return { subject, html: lines.filter(Boolean).join('\n') }
}

// ---- the run ----------------------------------------------------------------

/** An order waiting for a card payment, and the few things the run may do to it. */
export interface PendingPayment {
  orderNumber: string
  amountCents: number
  immediateCapture: boolean
  buyer: { name: string | null; email: string | null; phone: string | null }
  adminUrl: string
  /** Move the order from "awaiting payment" to "paid", atomically. False when something else already did. */
  claimPaid(tx: TilopayTransaction, method: string | null): Promise<boolean>
  /** Everything that follows a payment. True when the order ended up complete. */
  finish(): Promise<boolean>
  /** Record on the order that staff were told, atomically. False when they already were. */
  claimAlert(detail: string): Promise<boolean>
  /** Undo claimAlert (the email did not go out). */
  releaseAlert(): Promise<void>
  /** The Mindbody tender a sale with this method string is registered under. */
  assumedTender(method: string | null): string
}

export interface ReconcileDeps {
  consult(orderNumber: string): Promise<TilopayConsultResult>
  /** Send the internal notice. False when it was not accepted (or there is nowhere to send it). */
  notify(email: { subject: string; html: string }): Promise<boolean>
  sleep(ms: number): Promise<void>
}

export type ReconcileOutcome =
  /** Tilopay could not be asked: try again later. */
  | { result: 'unknown'; error: string }
  | { result: 'not_paid' }
  /** Paid, and the redirect (or another run) took the order first. */
  | { result: 'claimed_elsewhere' }
  | { result: 'completed' | 'processing'; transactionId: string; notified: boolean }
  | { result: 'review'; reason: ReviewReason; transactionId: string; notified: boolean }

export async function reconcilePendingPayment(
  p: PendingPayment,
  deps: ReconcileDeps,
  opts: {
    /** Pause between seeing the approval and taking the order, so a redirect already on its way wins. */
    graceMs?: number
    hint?: MethodHint
  } = {}
): Promise<ReconcileOutcome> {
  const answer = await deps.consult(p.orderNumber)
  if (!answer.ok) return { result: 'unknown', error: answer.error }

  const verdict = judgeTilopayPayment({
    orderNumber: p.orderNumber,
    amountCents: p.amountCents,
    immediateCapture: p.immediateCapture,
    transactions: answer.transactions,
  })
  if (verdict.kind === 'not_paid') return { result: 'not_paid' }

  const { tx } = verdict
  const notice = { orderNumber: p.orderNumber, amountCents: p.amountCents, tx, buyer: p.buyer, adminUrl: p.adminUrl }

  if (verdict.kind === 'review') {
    // The order keeps its state, so "told once" has to be written down first.
    if (!(await p.claimAlert(reviewDetail(tx, verdict.reason)))) {
      return { result: 'review', reason: verdict.reason, transactionId: tx.id, notified: false }
    }
    const notified = await deps.notify(paymentNoticeEmail({ ...notice, kind: 'review', reason: verdict.reason }))
    if (!notified) await p.releaseAlert()
    return { result: 'review', reason: verdict.reason, transactionId: tx.id, notified }
  }

  if (opts.graceMs) await deps.sleep(opts.graceMs)
  const method = recoveredMethod(tx, opts.hint)
  // Winning this claim is what makes the notice below a once-per-order event.
  if (!(await p.claimPaid(tx, method))) return { result: 'claimed_elsewhere' }

  let done = false
  try {
    done = await p.finish()
  } catch (e) {
    console.error('payment recovery: finishing failed (the cron retries):', p.orderNumber, e)
  }
  const kind = done ? 'completed' : 'processing'
  const notified = await deps.notify(
    paymentNoticeEmail({
      ...notice,
      kind,
      assumedTender: paymentSummary(method).brand ? undefined : p.assumedTender(method),
    })
  )
  return { result: kind, transactionId: tx.id, notified }
}
