import crypto from 'crypto'
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import {
  verifyTilopayHash,
  tilopaySignedAmounts,
  tilopayAmountToCents,
  parseTilopayConsult,
  consultTilopayOrder,
  readTilopayModification,
  captureTilopayPayment,
  voidTilopayPayment,
  refundTilopayPayment,
  createTilopayPayment,
} from './tilopay'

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

// ---- /consult: what Tilopay itself says about an order ----------------------

// Shaped like a real answer (read on 2026-12-02 for MO-0003FD, values replaced).
// It differs from the published example: the order number comes back prefixed,
// the card fields are empty and the money fields are strings.
const consultRow = (over: Record<string, unknown> = {}) => ({
  id_tilopay: 6590904,
  email: 'buyer@example.com',
  orderNumber: 'ABCDEFGHI-MO-0003FD',
  amount: '1000.00',
  currency: 'USD',
  merchantId: '12345678',
  paymentLabel: 'Contado',
  code: '1',
  response: 'Transaccion aprobada',
  payment_details: null,
  auth: '123456',
  commission: '29.00',
  iva_commission: '0.00',
  retention_iva: '0.00',
  retention_rent: '0.00',
  cost: '11.67',
  cost_iva: '0.00',
  net_to_liquidate: '959.33',
  capture: 'Capture',
  card: '',
  last: '',
  environment: 'Test',
  type: 'Payment',
  date: '2026-12-02 14:31:14',
  ...over,
})

describe('tilopayAmountToCents', () => {
  it.each([
    ['1000.00', 100000],
    ['1,000.00', 100000],
    ['1,234,567.89', 123456789],
    ['50.00', 5000],
    ['19.99', 1999],
    ['0.07', 7],
    ['5', 500],
    [5, 500],
    [19.99, 1999],
  ])('reads %j as %i cents', (amount, cents) => {
    expect(tilopayAmountToCents(amount)).toBe(cents)
  })

  it.each([[''], [null], [undefined], ['abc'], ['12.3.4'], ['1.000,00'], [{}], [-5], ['-5.00'], [Number.NaN]])(
    'does not guess an amount out of %j',
    (amount) => {
      expect(tilopayAmountToCents(amount)).toBeNull()
    }
  )
})

describe('parseTilopayConsult', () => {
  it('reads an approved payment', () => {
    expect(parseTilopayConsult({ type: '200', message: 'success', response: [consultRow()] })).toEqual([
      {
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
        environment: 'Test',
        type: 'Payment',
        date: '2026-12-02 14:31:14',
        email: 'buyer@example.com',
      },
    ])
  })

  // The buyer can change it on Tilopay's page, and Tilopay signs the return
  // with this one (see tilopayReturn.ts): kept exactly as Tilopay holds it.
  it('keeps the email as Tilopay holds it, capitals included, and null when it holds none', () => {
    const [typed, none] = parseTilopayConsult({
      type: '200', message: 'success', response: [consultRow({ email: 'Buyer@Example.com' }), consultRow({ email: '' })],
    })
    expect(typed.email).toBe('Buyer@Example.com')
    expect(none.email).toBeNull()
  })

  it('reads a payment that was started and never completed: no code, no authorization', () => {
    const [tx] = parseTilopayConsult({ type: '200', message: 'success', response: [consultRow({ code: '', response: '', auth: '', amount: '50.00' })] })
    expect(tx).toMatchObject({ code: '', auth: null, amountCents: 5000 })
  })

  it('keeps the card digits when Tilopay reports them', () => {
    const [tx] = parseTilopayConsult({ type: '200', message: '', response: [consultRow({ card: '4021', last: '5221' })] })
    expect(tx).toMatchObject({ cardPrefix: '4021', last4: '5221' })
  })

  it('gives no transactions for an order Tilopay does not know', () => {
    expect(parseTilopayConsult({ type: '200', message: 'Does not exist', response: [] })).toEqual([])
  })

  it('gives no transactions for a body that is not a consult answer', () => {
    expect(parseTilopayConsult(null)).toEqual([])
    expect(parseTilopayConsult('Unauthorized')).toEqual([])
    expect(parseTilopayConsult({ type: '400', message: 'bad request' })).toEqual([])
    expect(parseTilopayConsult({ type: '200', response: 'nope' })).toEqual([])
    expect(parseTilopayConsult({ type: '200', response: [null, 'x', 7] })).toEqual([])
  })
})

describe('consultTilopayOrder', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks Tilopay for the order by its number, with the API token and the integration key', async () => {
    const fetchMock = vi.fn(async () => json({ type: '200', message: 'success', response: [consultRow()] }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await consultTilopayOrder('MO-0003FD', 'tok-123')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://app.tilopay.com/api/v1/consult')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-123')
    expect(JSON.parse(init.body as string)).toEqual({ key: KEY, orderNumber: 'MO-0003FD', merchantId: '' })
    expect(result).toMatchObject({ ok: true, transactions: [{ id: '6590904', code: '1', amountCents: 100000 }] })
  })

  it('logs in first when no token is passed', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/login')
        ? json({ access_token: 'fresh-token', token_type: 'bearer', expires_in: 86400 })
        : json({ type: '200', message: 'Does not exist', response: [] })
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await consultTilopayOrder('MO-ZZZZZZ')

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'https://app.tilopay.com/api/v1/login',
      'https://app.tilopay.com/api/v1/consult',
    ])
    const init = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer fresh-token')
    expect(result).toEqual({ ok: true, transactions: [] })
  })

  it('reports a failure instead of "not paid" when Tilopay refuses the call', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'Unauthorized' }, 401)))
    expect(await consultTilopayOrder('MO-0003FD', 'expired')).toEqual({ ok: false, error: 'HTTP 401' })
  })

  it('reports a failure when the answer is not a consult answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>gateway timeout</html>', { status: 200 })))
    expect((await consultTilopayOrder('MO-0003FD', 'tok')).ok).toBe(false)

    vi.stubGlobal('fetch', vi.fn(async () => json({ type: '400', message: 'Invalid key' })))
    expect(await consultTilopayOrder('MO-0003FD', 'tok')).toEqual({ ok: false, error: 'Invalid key' })
  })

  it('reports a failure when Tilopay cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('socket hang up') }))
    expect(await consultTilopayOrder('MO-0003FD', 'tok')).toEqual({ ok: false, error: 'socket hang up' })
  })
})

// processModification (capture, void, refund). The bodies are the ones in
// Tilopay's documentation (procesos-operativos/process-modification and
// /errors): the result is in the body, and an HTTP 200 does not mean it worked.
const APPROVED = { type: '100', transactionId: 954183, ReasonCode: '1101', ReasonCodeDescription: 'Transaccion aprobada', OrderHash: 'abc' }
const REJECTED = { type: '100', transactionId: 954183, ReasonCode: '3', ReasonCodeDescription: 'Invalid Retrieval reference number', OrderHash: 'abc' }
const NO_SUCH_ORDER = { type: '400', message: 'Order number: MO-0004AB does not exist' }

describe('readTilopayModification', () => {
  it('reads the documented approval', () => {
    expect(readTilopayModification(APPROVED)).toBe('approved')
  })

  it('reads an approval whose codes come as numbers', () => {
    expect(readTilopayModification({ ...APPROVED, type: 100, ReasonCode: 1101 })).toBe('approved')
  })

  it('reads the documented rejection: processed, with a reason code that is not the approval', () => {
    expect(readTilopayModification(REJECTED)).toBe('rejected')
  })

  it.each(['300', '400', 400, '500'])('reads an error envelope of type %s as a rejection', (type) => {
    expect(readTilopayModification({ type, message: 'Order number: MO-0004AB does not exist' })).toBe('rejected')
  })

  it('reads an { error } body as a rejection', () => {
    expect(readTilopayModification({ error: 'Unauthorized' })).toBe('rejected')
  })

  // The documentation gives 1101 as the approval. Should Tilopay ever approve
  // under another code, its own wording is believed before a charge that went
  // through is called a failure.
  it('believes "aprobada" in the description when the code is not the documented one', () => {
    expect(readTilopayModification({ type: '100', ReasonCode: '00', ReasonCodeDescription: 'Transacción aprobada' })).toBe('approved')
  })

  it('does not believe a description that says it was not approved', () => {
    expect(readTilopayModification({ type: '100', ReasonCode: '5', ReasonCodeDescription: 'Transaccion no aprobada' })).toBe('rejected')
    expect(readTilopayModification({ type: '100', ReasonCode: '5', ReasonCodeDescription: 'Not approved' })).toBe('rejected')
  })

  it.each([
    ['nothing', null],
    ['text', '<html>ok</html>'],
    ['an empty object', {}],
    ['a list', []],
    ['"processed" with no reason code', { type: '100', transactionId: 954183 }],
    ['a shape nobody documented', { status: 'ok', id: 954183 }],
  ])('says "unrecognized" for %s, instead of guessing', (_what, body) => {
    expect(readTilopayModification(body)).toBe('unrecognized')
  })
})

describe('captureTilopayPayment, voidTilopayPayment and refundTilopayPayment', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  /** Tilopay, answering the login and then `answer` to the modification. */
  const tilopay = (answer: () => Response) => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/login') ? json({ access_token: 'tok-123' }) : answer()
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }
  const sent = (fetchMock: ReturnType<typeof tilopay>) => {
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    return { url, auth: (init.headers as Record<string, string>).Authorization, body: JSON.parse(init.body as string) }
  }
  let logged: { error: ReturnType<typeof vi.spyOn>; warn: ReturnType<typeof vi.spyOn> }

  beforeAll(() => {
    logged = {
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    }
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    logged.error.mockClear()
    logged.warn.mockClear()
  })
  afterAll(() => {
    logged.error.mockRestore()
    logged.warn.mockRestore()
  })

  it('sends the modification for the order number, as capture (1), refund (2) or reversal (3)', async () => {
    const capture = tilopay(() => json(APPROVED))
    await captureTilopayPayment('MO-0004AB', 10000)
    expect(sent(capture)).toEqual({
      url: 'https://app.tilopay.com/api/v1/processModification',
      auth: 'Bearer tok-123',
      body: { orderNumber: 'MO-0004AB', key: KEY, amount: '100.00', type: 1, hashVersion: 'V2' },
    })

    const refund = tilopay(() => json(APPROVED))
    await refundTilopayPayment('MO-0004AB', 2550)
    expect(sent(refund).body).toMatchObject({ amount: '25.50', type: 2 })

    const reversal = tilopay(() => json(APPROVED))
    await voidTilopayPayment('MO-0004AB', 10000)
    expect(sent(reversal).body).toMatchObject({ amount: '100.00', type: 3 })
  })

  it('is ok when Tilopay approves', async () => {
    tilopay(() => json(APPROVED))
    expect(await captureTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: true, raw: APPROVED })
    expect(logged.error).not.toHaveBeenCalled()
    expect(logged.warn).not.toHaveBeenCalled()
  })

  it('is NOT ok when Tilopay rejects a capture with HTTP 200, and keeps its answer', async () => {
    tilopay(() => json(REJECTED))
    expect(await captureTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: false, raw: REJECTED })
    expect(logged.error).toHaveBeenCalledTimes(1)
  })

  it('is NOT ok when Tilopay rejects a refund with HTTP 200', async () => {
    tilopay(() => json(REJECTED))
    expect(await refundTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: false, raw: REJECTED })
  })

  it('is NOT ok when Tilopay answers a reversal with an error envelope and HTTP 200', async () => {
    tilopay(() => json(NO_SUCH_ORDER))
    expect(await voidTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: false, raw: NO_SUCH_ORDER })
  })

  it('is not ok on an HTTP error, whatever the body says', async () => {
    tilopay(() => json(APPROVED, 500))
    expect(await captureTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: false, raw: APPROVED })
  })

  // Nothing in the body says it failed, and nothing says it worked: read by
  // the HTTP status as before, and say so in the log.
  it('falls back to the HTTP status for an answer it does not recognize, and logs it', async () => {
    tilopay(() => json({ status: 'ok', id: 954183 }))
    expect(await captureTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: true, raw: { status: 'ok', id: 954183 } })
    expect(logged.warn).toHaveBeenCalledTimes(1)

    tilopay(() => new Response('<html>ok</html>', { status: 200 }))
    expect(await captureTilopayPayment('MO-0004AB', 10000)).toEqual({ ok: true, raw: null })
  })

  // Tilopay could not be asked, or did not answer. These calls move money, so
  // they never throw: the caller always gets a result it has to deal with,
  // and the result says whether Tilopay may have acted.
  describe('when there is no answer to read', () => {
    const modificationCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/processModification')).length

    it.each([
      ['the login is refused', async () => json({ error: 'Unauthorized' }, 401)],
      ['the login answers without a token', async () => json({ message: 'ok' })],
      ['the login cannot be reached', async () => { throw new Error('getaddrinfo ENOTFOUND app.tilopay.com') }],
    ])('says nothing was sent when %s, and never asks for the modification', async (_what, login) => {
      const fetchMock = vi.fn(async (url: string) => (url.endsWith('/login') ? login() : json(APPROVED)))
      vi.stubGlobal('fetch', fetchMock)

      const result = await captureTilopayPayment('MO-0004AB', 10000)

      expect(result).toMatchObject({ ok: false, unanswered: 'not_sent' })
      expect(modificationCalls(fetchMock)).toBe(0)
      expect(logged.error).toHaveBeenCalledTimes(1)
    })

    it('says nothing was sent when Tilopay is not configured', async () => {
      const fetchMock = vi.fn(async () => json(APPROVED))
      vi.stubGlobal('fetch', fetchMock)
      const key = process.env.TILOPAY_API_KEY
      delete process.env.TILOPAY_API_KEY
      try {
        expect(await voidTilopayPayment('MO-0004AB', 10000)).toMatchObject({ ok: false, unanswered: 'not_sent' })
      } finally {
        process.env.TILOPAY_API_KEY = key
      }
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it.each([
      ['capture', () => captureTilopayPayment('MO-0004AB', 10000)],
      ['void', () => voidTilopayPayment('MO-0004AB', 10000)],
      ['refund', () => refundTilopayPayment('MO-0004AB', 10000)],
    ])('says Tilopay may have done it when the %s was sent and no answer came back', async (_what, call) => {
      tilopay(() => { throw new Error('socket hang up') })

      const result = await call()

      expect(result).toMatchObject({ ok: false, unanswered: 'no_answer' })
      expect((result.raw as { error: string }).error).toMatch(/socket hang up/)
      expect(logged.error).toHaveBeenCalledTimes(1)
    })

    it('does not mark an answer that did come back, approved or rejected', async () => {
      tilopay(() => json(APPROVED))
      expect((await captureTilopayPayment('MO-0004AB', 10000)).unanswered).toBeUndefined()
      tilopay(() => json(REJECTED))
      expect((await captureTilopayPayment('MO-0004AB', 10000)).unanswered).toBeUndefined()
    })

    // A call that hangs would hold the request until the platform kills the
    // function, and then nothing at all is recorded. With a time limit the
    // call ends by itself and is dealt with like any other missing answer.
    it('gives the login and the modification a time limit', async () => {
      const fetchMock = tilopay(() => json(APPROVED))

      await captureTilopayPayment('MO-0004AB', 10000)

      const signals = fetchMock.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].signal)
      expect(signals).toHaveLength(2)
      for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal)
    })

    it('reads a modification that ran out of time as sent and unanswered', async () => {
      tilopay(() => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') })

      const result = await captureTilopayPayment('MO-0004AB', 10000)

      expect(result).toMatchObject({ ok: false, unanswered: 'no_answer' })
      expect((result.raw as { error: string }).error).toMatch(/timeout/)
    })

    // The time limit also covers reading the answer. A "200" whose body never
    // arrives says nothing about what Tilopay did, so it is not read as done.
    it('reads an answer that was cut off before its body arrived as sent and unanswered', async () => {
      tilopay(() => new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
          },
        }),
        { status: 200 }
      ))

      const result = await captureTilopayPayment('MO-0004AB', 10000)

      expect(result).toMatchObject({ ok: false, unanswered: 'no_answer' })
      expect(logged.error).toHaveBeenCalledTimes(1)
    })
  })
})

describe('createTilopayPayment', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('gives the login and the payment request a time limit', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      new Response(
        JSON.stringify(url.endsWith('/login') ? { access_token: 'tok-123' } : { url: 'https://tilopay.example/pay/abc' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const url = await createTilopayPayment({
      orderNumber: 'MO-0004AB', amountCents: 10000, redirectUrl: 'https://mimosa.example/api/checkout/callback',
      buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com',
    })

    expect(url).toBe('https://tilopay.example/pay/abc')
    const signals = fetchMock.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].signal)
    expect(signals).toHaveLength(2)
    for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal)
  })
})
