import crypto from 'crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { TilopayConsultResult, TilopayTransaction } from './tilopay'
import { namesTakenPayment, signedForTilopayRecord } from './tilopayReturn'

// Test-only credentials: the hash is keyed with them, nothing is sent anywhere.
const KEY = 'test-key-0000'
const USER = 'test-user'
const PASSWORD = 'test-password'

const saved = {
  key: process.env.TILOPAY_API_KEY,
  user: process.env.TILOPAY_API_USER,
  password: process.env.TILOPAY_PASSWORD,
}
beforeAll(() => {
  process.env.TILOPAY_API_KEY = KEY
  process.env.TILOPAY_API_USER = USER
  process.env.TILOPAY_PASSWORD = PASSWORD
})
afterAll(() => {
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  restore('TILOPAY_API_KEY', saved.key)
  restore('TILOPAY_API_USER', saved.user)
  restore('TILOPAY_PASSWORD', saved.password)
})

const ORDER = 'MO-00041A'
const TPT = '6612345'
/** The email on the order: what the buyer typed on the site. */
const ON_THE_ORDER = 'ana@example.com'
/** The one the buyer left on Tilopay's payment page. */
const AT_TILOPAY = 'ana.trabajo@example.com'

/** The hash as Tilopay builds it for an approved $84.53 payment, signed for `email`. */
function signedFor(email: string, over: { code?: string } = {}): string {
  const params: Record<string, string> = {
    api_Key: KEY,
    api_user: USER,
    orderId: TPT,
    external_orden_id: ORDER,
    amount: '84.53',
    currency: 'USD',
    responseCode: over.code ?? '1',
    auth: '123456',
    email,
  }
  const payload = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, '+')}`)
    .join('&')
  return crypto.createHmac('sha256', `${TPT}|${KEY}|${PASSWORD}`).update(payload).digest('hex')
}

/** The return as the buyer's browser brings it. */
const returned = (OrderHash: string) => ({
  code: '1',
  auth: '123456',
  tpt: TPT,
  OrderHash,
  orderNumber: ORDER,
  amountCents: 8453,
})

const row = (over: Partial<TilopayTransaction> = {}): TilopayTransaction => ({
  id: TPT, orderNumber: `ABCDEFGHI-${ORDER}`, amountCents: 8453, currency: 'USD', code: '1',
  description: 'Transaccion aprobada', auth: '123456', capture: 'Capture', cardPrefix: null, last4: null,
  environment: 'Production', type: 'Payment', date: '2026-12-07 09:55:30', email: AT_TILOPAY,
  ...over,
})
const record = (...rows: TilopayTransaction[]): TilopayConsultResult => ({ ok: true, transactions: rows })

describe('signedForTilopayRecord', () => {
  it('accepts a return signed for the email Tilopay holds for the order, when that is not the order\'s own', () => {
    expect(signedForTilopayRecord(returned(signedFor(AT_TILOPAY)), record(row()))).toBe(true)
  })

  // MO-000416 on 7 Dec 2026: the same address, written with capitals at Tilopay.
  it('accepts it when the two addresses differ only in their capitals', () => {
    const typed = 'Ana@Example.com'
    expect(signedForTilopayRecord(returned(signedFor(typed)), record(row({ email: typed })))).toBe(true)
  })

  it('accepts it from any of the payments Tilopay holds for the order', () => {
    const firstTry = row({ id: '6612300', code: '', auth: null, email: ON_THE_ORDER })
    expect(signedForTilopayRecord(returned(signedFor(AT_TILOPAY)), record(firstTry, row()))).toBe(true)
  })

  it('rejects a return that is signed for neither address', () => {
    expect(signedForTilopayRecord(returned(signedFor('someone.else@example.com')), record(row()))).toBe(false)
  })

  it('rejects a return with no signature, or with one nobody signed', () => {
    expect(signedForTilopayRecord(returned(''), record(row()))).toBe(false)
    expect(signedForTilopayRecord(returned('not-a-valid-hash'), record(row()))).toBe(false)
  })

  it('rejects a declined return passed off as approved, whatever Tilopay holds', () => {
    expect(signedForTilopayRecord(returned(signedFor(AT_TILOPAY, { code: '12' })), record(row()))).toBe(false)
  })

  it('does not use what Tilopay holds for another order', () => {
    const another = row({ orderNumber: 'ABCDEFGHI-MO-00041B' })
    expect(signedForTilopayRecord(returned(signedFor(AT_TILOPAY)), record(another))).toBe(false)
  })

  it('is no proof when Tilopay could not be asked, has nothing for the order, or holds no email', () => {
    const hash = signedFor(AT_TILOPAY)
    expect(signedForTilopayRecord(returned(hash), { ok: false, error: 'HTTP 503' })).toBe(false)
    expect(signedForTilopayRecord(returned(hash), record())).toBe(false)
    expect(signedForTilopayRecord(returned(hash), record(row({ email: null })))).toBe(false)
  })
})

describe('namesTakenPayment', () => {
  const taken = { tpt: TPT, auth: '123456' }

  it('is true for a return with the transaction and the authorization the order took', () => {
    expect(namesTakenPayment({ tpt: TPT, auth: '123456' }, taken)).toBe(true)
  })

  it('is false when either one differs or is missing from the return', () => {
    expect(namesTakenPayment({ tpt: TPT, auth: '000000' }, taken)).toBe(false)
    expect(namesTakenPayment({ tpt: '6612346', auth: '123456' }, taken)).toBe(false)
    expect(namesTakenPayment({ tpt: TPT, auth: null }, taken)).toBe(false)
    expect(namesTakenPayment({ tpt: null, auth: '123456' }, taken)).toBe(false)
  })

  // Two empty values are not "the same payment".
  it('is false for an order that has no payment on record', () => {
    expect(namesTakenPayment({ tpt: null, auth: null }, { tpt: null, auth: null })).toBe(false)
    expect(namesTakenPayment({ tpt: '', auth: '' }, { tpt: '', auth: '' })).toBe(false)
    expect(namesTakenPayment({ tpt: TPT, auth: '' }, { tpt: TPT, auth: null })).toBe(false)
  })
})
