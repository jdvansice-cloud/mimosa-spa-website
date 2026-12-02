import crypto from 'crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { verifyTilopayHash, tilopaySignedAmounts } from './tilopay'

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

const ORDER = 'MO-0003FD'
const TPT = '6590904'
const EMAIL = 'buyer@example.com'

/** The hash as Tilopay builds it, with the amount written the way it is passed in. */
function tilopayHash(amount: string, over: { code?: string; auth?: string; email?: string } = {}): string {
  const params: Record<string, string> = {
    api_Key: KEY,
    api_user: USER,
    orderId: TPT,
    external_orden_id: ORDER,
    amount,
    currency: 'USD',
    responseCode: over.code ?? '1',
    auth: over.auth ?? '123456',
    email: over.email ?? EMAIL,
  }
  const payload = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, '+')}`)
    .join('&')
  return crypto.createHmac('sha256', `${TPT}|${KEY}|${PASSWORD}`).update(payload).digest('hex')
}

const callback = (amountCents: number, OrderHash: string, over: Partial<Parameters<typeof verifyTilopayHash>[0]> = {}) => ({
  code: '1',
  auth: '123456',
  tpt: TPT,
  OrderHash,
  orderNumber: ORDER,
  amountCents,
  buyerEmail: EMAIL,
  ...over,
})

describe('tilopaySignedAmounts', () => {
  it('under 1,000 there is one way to write the amount', () => {
    expect(tilopaySignedAmounts(5000)).toEqual(['50.00'])
    expect(tilopaySignedAmounts(99999)).toEqual(['999.99'])
  })
  it('from 1,000 up Tilopay groups the thousands; the plain form is kept as a fallback', () => {
    expect(tilopaySignedAmounts(100000)).toEqual(['1,000.00', '1000.00'])
    expect(tilopaySignedAmounts(135050)).toEqual(['1,350.50', '1350.50'])
    expect(tilopaySignedAmounts(123456789)).toEqual(['1,234,567.89', '1234567.89'])
  })
})

describe('verifyTilopayHash', () => {
  it('accepts a payment under $1,000', () => {
    expect(verifyTilopayHash(callback(10000, tilopayHash('100.00')))).toBe(true)
  })

  // Seen on 2026-12-02 with a $1,000 Privilege card (MO-0003FD): Tilopay approved
  // and charged, but signed the amount as "1,000.00" and the site compared
  // against "1000.00", so the buyer landed on the error page with no card.
  it('accepts $1,000 signed the way Tilopay signs it, with a thousands separator', () => {
    expect(verifyTilopayHash(callback(100000, tilopayHash('1,000.00')))).toBe(true)
  })

  it('accepts other amounts over $1,000', () => {
    expect(verifyTilopayHash(callback(135050, tilopayHash('1,350.50')))).toBe(true)
    expect(verifyTilopayHash(callback(250000, tilopayHash('2,500.00')))).toBe(true)
  })

  it('still accepts the plain form, should Tilopay ever sign without the separator', () => {
    expect(verifyTilopayHash(callback(100000, tilopayHash('1000.00')))).toBe(true)
  })

  it('rejects a hash signed for a different amount', () => {
    expect(verifyTilopayHash(callback(100000, tilopayHash('100.00')))).toBe(false)
    expect(verifyTilopayHash(callback(100000, tilopayHash('1,000.01')))).toBe(false)
  })

  it('rejects a changed response code, authorization or email', () => {
    const hash = tilopayHash('1,000.00', { code: '12' })
    expect(verifyTilopayHash(callback(100000, hash))).toBe(false) // declined hash replayed as approved
    expect(verifyTilopayHash(callback(100000, tilopayHash('1,000.00'), { auth: '999999' }))).toBe(false)
    expect(verifyTilopayHash(callback(100000, tilopayHash('1,000.00'), { buyerEmail: 'other@example.com' }))).toBe(false)
  })

  it('rejects a missing or malformed hash', () => {
    expect(verifyTilopayHash(callback(100000, ''))).toBe(false)
    expect(verifyTilopayHash(callback(100000, 'abc'))).toBe(false)
    expect(verifyTilopayHash(callback(100000, tilopayHash('1,000.00'), { tpt: null }))).toBe(false)
  })
})
