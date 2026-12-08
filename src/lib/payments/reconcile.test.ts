import { describe, it, expect } from 'vitest'
import {
  judgeTilopayPayment,
  recoveredMethod,
  paymentNoticeEmail,
  reconcilePendingPayment,
  type PendingPayment,
  type ReconcileDeps,
} from './reconcile'
import type { TilopayConsultResult, TilopayTransaction } from './tilopay'
import { paymentSummary } from '@/lib/giftshop/paymentSummary'

const tx = (over: Partial<TilopayTransaction> = {}): TilopayTransaction => ({
  id: '6590904',
  orderNumber: 'ABCDEFGHI-MO-0003FD',
  amountCents: 100000,
  currency: 'USD',
  code: '1',
  description: 'Transaccion aprobada',
  auth: '123456',
  capture: 'Capture',
  cardPrefix: null,
  last4: null,
  environment: 'Production',
  type: 'Payment',
  date: '2026-12-02 14:31:14',
  email: 'buyer@example.com',
  ...over,
})

const judge = (transactions: TilopayTransaction[], over: { amountCents?: number; immediateCapture?: boolean } = {}) =>
  judgeTilopayPayment({
    orderNumber: 'MO-0003FD',
    amountCents: over.amountCents ?? 100000,
    immediateCapture: over.immediateCapture ?? true,
    transactions,
  })

describe('judgeTilopayPayment', () => {
  it('is not paid when Tilopay has nothing for the order', () => {
    expect(judge([])).toEqual({ kind: 'not_paid' })
  })

  it('is not paid when the payment was started and never completed', () => {
    expect(judge([tx({ code: '', description: '', auth: null })])).toEqual({ kind: 'not_paid' })
  })

  it('is not paid when the card was declined', () => {
    expect(judge([tx({ code: '51', description: 'Fondos insuficientes', auth: null })])).toEqual({ kind: 'not_paid' })
  })

  it('is paid when Tilopay approved and captured exactly the order amount', () => {
    expect(judge([tx()])).toEqual({ kind: 'paid', tx: tx() })
  })

  it('is paid when a declined attempt was followed by an approved one', () => {
    const declined = tx({ id: '6590900', code: '51', auth: null })
    expect(judge([declined, tx()])).toEqual({ kind: 'paid', tx: tx() })
  })

  it('accepts the order number bare, as well as behind the merchant prefix', () => {
    expect(judge([tx({ orderNumber: 'MO-0003FD' })]).kind).toBe('paid')
  })

  it('ignores a transaction that belongs to another order', () => {
    expect(judge([tx({ orderNumber: 'ABCDEFGHI-MO-0003FE' })])).toEqual({ kind: 'not_paid' })
    expect(judge([tx({ orderNumber: 'ABCDEFGHI-XMO-0003FD' })])).toEqual({ kind: 'not_paid' })
    expect(judge([tx({ orderNumber: 'ABCDEFGHI-MO-0003FD-G1' })])).toEqual({ kind: 'not_paid' })
  })

  it('wants a person when the approved amount is not the order amount', () => {
    expect(judge([tx({ amountCents: 10000 })])).toEqual({ kind: 'review', reason: 'amount_mismatch', tx: tx({ amountCents: 10000 }) })
    expect(judge([tx({ amountCents: null })])).toMatchObject({ kind: 'review', reason: 'amount_mismatch' })
  })

  it('wants a person when the currency is not dollars', () => {
    expect(judge([tx({ currency: 'CRC' })])).toMatchObject({ kind: 'review', reason: 'currency_mismatch' })
  })

  it('wants a person when the money is approved but not captured', () => {
    expect(judge([tx({ capture: 'Authorization' })])).toMatchObject({ kind: 'review', reason: 'not_captured' })
    expect(judge([tx({ capture: '' })])).toMatchObject({ kind: 'review', reason: 'not_captured' })
  })

  it('wants a person for an order with a treatment: the slot was never booked', () => {
    expect(judge([tx({ capture: 'Authorization' })], { immediateCapture: false })).toMatchObject({
      kind: 'review',
      reason: 'has_services',
    })
    expect(judge([tx()], { immediateCapture: false })).toMatchObject({ kind: 'review', reason: 'has_services' })
  })

  it('wants a person when Tilopay shows more than the one approved payment (a refund, a reversal)', () => {
    const refund = tx({ id: '6590999', type: 'Refund' })
    expect(judge([tx(), refund])).toEqual({ kind: 'review', reason: 'modified', tx: tx() })
    expect(judge([refund])).toMatchObject({ kind: 'review', reason: 'modified' })
  })
})

describe('recoveredMethod', () => {
  it('is unknown when Tilopay reports no card digits and there is no redirect to read', () => {
    expect(recoveredMethod(tx())).toBeNull()
  })

  it('uses the card digits Tilopay reports', () => {
    const method = recoveredMethod(tx({ cardPrefix: '4021', last4: '5221' }))
    expect(paymentSummary(method)).toEqual({ brand: 'Visa', last4: '5221' })
  })

  it('takes the brand from the redirect only when it names the same Tilopay transaction', () => {
    const hint = { tpt: '6590904', selectedMethod: '', crd: '', brand: 'American Express', lastDigits: '1005' }
    expect(paymentSummary(recoveredMethod(tx(), hint))).toEqual({ brand: 'American Express', last4: '1005' })
    expect(recoveredMethod(tx(), { ...hint, tpt: '1111111' })).toBeNull()
    expect(recoveredMethod(tx(), { ...hint, tpt: null })).toBeNull()
  })

  it('recognises Yappy from the redirect', () => {
    expect(paymentSummary(recoveredMethod(tx(), { tpt: '6590904', selectedMethod: '18' })).brand).toBe('Yappy')
  })
})

describe('paymentNoticeEmail', () => {
  const base = {
    orderNumber: 'MO-0003FD',
    amountCents: 100000,
    tx: tx(),
    buyer: { name: 'Ana Pérez', email: 'ana@example.com', phone: '50760001234' },
    adminUrl: 'https://mimosa.example/admin/pedidos',
  }

  it('names the order, the amount and the Tilopay transaction in the subject', () => {
    const { subject } = paymentNoticeEmail({ ...base, kind: 'review', reason: 'has_services' })
    expect(subject).toBe('Pago aprobado en Tilopay sin pedido completado: MO-0003FD, $1,000.00, transacción 6590904')
  })

  it('says the order was completed when the site finished it by itself', () => {
    const { subject, html } = paymentNoticeEmail({ ...base, kind: 'completed' })
    expect(subject).toBe('Pedido completado tras verificar el pago en Tilopay: MO-0003FD, $1,000.00, transacción 6590904')
    expect(html).not.toContain('sin pedido completado')
    expect(html).toContain('No hay que hacer nada')
  })

  it('says the site keeps retrying when the payment was taken but a later step failed', () => {
    const { subject, html } = paymentNoticeEmail({ ...base, kind: 'processing' })
    expect(subject).toBe('Pago aprobado en Tilopay, pedido en proceso: MO-0003FD, $1,000.00, transacción 6590904')
    expect(html).toContain('https://mimosa.example/admin/pedidos')
  })

  it('tells staff why a person is needed', () => {
    const html = (reason: Parameters<typeof paymentNoticeEmail>[0]['reason'], t = tx()) =>
      paymentNoticeEmail({ ...base, kind: 'review', reason, tx: t }).html
    expect(html('has_services')).toContain('la cita no quedó reservada')
    expect(html('amount_mismatch', tx({ amountCents: 10000 }))).toContain('Tilopay reporta $100.00 y el pedido es por $1,000.00')
    expect(html('currency_mismatch', tx({ currency: 'CRC' }))).toContain('CRC')
    expect(html('not_captured', tx({ capture: 'Authorization' }))).toContain('no cobrado')
    expect(html('modified')).toContain('más de un movimiento')
  })

  it('gives staff the buyer to contact and the authorization number', () => {
    const { html } = paymentNoticeEmail({ ...base, kind: 'review', reason: 'amount_mismatch' })
    expect(html).toContain('Ana Pérez')
    expect(html).toContain('ana@example.com')
    expect(html).toContain('+50760001234')
    expect(html).toContain('123456')
  })

  it('escapes what the buyer typed', () => {
    const { html } = paymentNoticeEmail({
      ...base,
      kind: 'review',
      reason: 'amount_mismatch',
      buyer: { name: '<img src=x onerror=alert(1)>', email: 'a@b.co', phone: null },
    })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('flags a transaction made in Tilopay test mode', () => {
    expect(paymentNoticeEmail({ ...base, kind: 'completed', tx: tx({ environment: 'Test' }) }).html).toContain('modo de prueba')
    expect(paymentNoticeEmail({ ...base, kind: 'completed' }).html).not.toContain('modo de prueba')
  })

  it('warns when the sale was registered under a default tender because the method is unknown', () => {
    const { html } = paymentNoticeEmail({ ...base, kind: 'completed', assumedTender: 'Visa/MC Web' })
    expect(html).toContain('Visa/MC Web')
    expect(paymentNoticeEmail({ ...base, kind: 'completed' }).html).not.toContain('Visa/MC Web')
  })
})

// ---- the run itself: consult → judge → claim → finish → tell staff ----------

function harness(over: {
  consult?: TilopayConsultResult
  immediateCapture?: boolean
  claimPaid?: boolean
  finish?: boolean | Error
  claimAlert?: boolean
  notify?: boolean
} = {}) {
  const log: string[] = []
  const sent: Array<{ subject: string; html: string }> = []
  const payment: PendingPayment = {
    orderNumber: 'MO-0003FD',
    amountCents: 100000,
    immediateCapture: over.immediateCapture ?? true,
    buyer: { name: 'Ana Pérez', email: 'ana@example.com', phone: null },
    adminUrl: 'https://mimosa.example/admin/pedidos',
    claimPaid: async (t, method) => {
      log.push(`claimPaid:${t.id}:${method ?? 'unknown'}`)
      return over.claimPaid ?? true
    },
    finish: async () => {
      log.push('finish')
      if (over.finish instanceof Error) throw over.finish
      return over.finish ?? true
    },
    claimAlert: async (detail) => {
      log.push(`claimAlert:${detail}`)
      return over.claimAlert ?? true
    },
    releaseAlert: async () => {
      log.push('releaseAlert')
    },
    assumedTender: () => 'Visa/MC Web',
  }
  const deps: ReconcileDeps = {
    consult: async (orderNumber) => {
      log.push(`consult:${orderNumber}`)
      return over.consult ?? { ok: true, transactions: [tx()] }
    },
    notify: async (email) => {
      log.push('notify')
      sent.push(email)
      return over.notify ?? true
    },
    sleep: async (ms) => {
      log.push(`sleep:${ms}`)
    },
  }
  return { log, sent, payment, deps }
}

describe('reconcilePendingPayment', () => {
  it('does nothing when Tilopay cannot be asked', async () => {
    const h = harness({ consult: { ok: false, error: 'HTTP 401' } })
    expect(await reconcilePendingPayment(h.payment, h.deps)).toEqual({ result: 'unknown', error: 'HTTP 401' })
    expect(h.log).toEqual(['consult:MO-0003FD'])
  })

  it('does nothing when Tilopay has no approved payment', async () => {
    const h = harness({ consult: { ok: true, transactions: [tx({ code: '' })] } })
    expect(await reconcilePendingPayment(h.payment, h.deps)).toEqual({ result: 'not_paid' })
    expect(h.log).toEqual(['consult:MO-0003FD'])
    expect(h.sent).toEqual([])
  })

  it('finishes a paid gift-card order and tells staff once', async () => {
    const h = harness()
    const outcome = await reconcilePendingPayment(h.payment, h.deps)
    expect(outcome).toEqual({ result: 'completed', transactionId: '6590904', notified: true })
    expect(h.log).toEqual(['consult:MO-0003FD', 'claimPaid:6590904:unknown', 'finish', 'notify'])
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].subject).toBe('Pedido completado tras verificar el pago en Tilopay: MO-0003FD, $1,000.00, transacción 6590904')
    expect(h.sent[0].html).toContain('Visa/MC Web') // method unknown → staff are told which tender was assumed
  })

  it('waits before taking the order, so a redirect that is on its way wins', async () => {
    const h = harness()
    await reconcilePendingPayment(h.payment, h.deps, { graceMs: 20000 })
    expect(h.log.slice(0, 3)).toEqual(['consult:MO-0003FD', 'sleep:20000', 'claimPaid:6590904:unknown'])
  })

  it('stays silent when the redirect took the order first', async () => {
    const h = harness({ claimPaid: false })
    expect(await reconcilePendingPayment(h.payment, h.deps)).toEqual({ result: 'claimed_elsewhere' })
    expect(h.log).toEqual(['consult:MO-0003FD', 'claimPaid:6590904:unknown'])
    expect(h.sent).toEqual([])
  })

  it('passes the method read from the redirect on to the order', async () => {
    const h = harness()
    await reconcilePendingPayment(h.payment, h.deps, { hint: { tpt: '6590904', brand: 'Visa', lastDigits: '4242' } })
    expect(h.log[1]).toBe('claimPaid:6590904:||Visa|4242')
    expect(h.sent[0].html).not.toContain('Visa/MC Web') // method known → no tender warning
  })

  it('tells staff the order is still in process when a later step fails', async () => {
    for (const finish of [false, new Error('Mindbody down')]) {
      const h = harness({ finish })
      const outcome = await reconcilePendingPayment(h.payment, h.deps)
      expect(outcome).toEqual({ result: 'processing', transactionId: '6590904', notified: true })
      expect(h.sent[0].subject).toContain('pedido en proceso')
    }
  })

  it('leaves an order with a treatment alone and alerts staff', async () => {
    const h = harness({ immediateCapture: false })
    const outcome = await reconcilePendingPayment(h.payment, h.deps)
    expect(outcome).toEqual({ result: 'review', reason: 'has_services', transactionId: '6590904', notified: true })
    expect(h.log.filter((l) => l.startsWith('claimPaid') || l === 'finish')).toEqual([])
    expect(h.sent[0].subject).toBe('Pago aprobado en Tilopay sin pedido completado: MO-0003FD, $1,000.00, transacción 6590904')
  })

  it('records the alert on the order with the transaction, before sending', async () => {
    const h = harness({ consult: { ok: true, transactions: [tx({ amountCents: 10000 })] } })
    await reconcilePendingPayment(h.payment, h.deps)
    expect(h.log[1]).toMatch(/^claimAlert:Pago aprobado en Tilopay \(transacción 6590904\)/)
    expect(h.log[2]).toBe('notify')
  })

  it('alerts once: a later run for the same order sends nothing', async () => {
    const h = harness({ immediateCapture: false, claimAlert: false })
    const outcome = await reconcilePendingPayment(h.payment, h.deps)
    expect(outcome).toEqual({ result: 'review', reason: 'has_services', transactionId: '6590904', notified: false })
    expect(h.sent).toEqual([])
  })

  it('lets the next run try again when the alert email was not accepted', async () => {
    const h = harness({ immediateCapture: false, notify: false })
    const outcome = await reconcilePendingPayment(h.payment, h.deps)
    expect(outcome).toMatchObject({ result: 'review', notified: false })
    expect(h.log.at(-1)).toBe('releaseAlert')
  })
})
