import crypto from 'crypto'

// Tilopay hosted-checkout client (https://app.tilopay.com/api/v1/).
// Inert until TILOPAY_API_KEY / TILOPAY_API_USER / TILOPAY_PASSWORD are set.

const TILOPAY_BASE = process.env.TILOPAY_API_URL || 'https://app.tilopay.com/api/v1/'

// Every call has a time limit. Without one, a call that hangs holds the
// request until the platform kills the function, and then nothing is recorded
// at all: no failure on the order, no answer for the customer. With one, the
// call ends by itself and the caller deals with it (a capture, void or refund
// that runs out of time is "sent, no answer": see processModification).
// A change to the card is given longer than a read: giving up on one that
// Tilopay is still working on leaves its outcome unknown.
const TIMEOUT_MS = 15_000
const MODIFICATION_TIMEOUT_MS = 30_000

function creds() {
  const key = process.env.TILOPAY_API_KEY
  const user = process.env.TILOPAY_API_USER
  const password = process.env.TILOPAY_PASSWORD
  if (!key || !user || !password) return null
  return { key, user, password }
}

export function isTilopayConfigured(): boolean {
  return creds() !== null
}

/** API token (valid for a day). Pass it to several calls of one run instead of logging in for each. */
export async function tilopayLogin(): Promise<string> {
  const c = creds()
  if (!c) throw new Error('Tilopay not configured')
  const res = await fetch(`${TILOPAY_BASE}login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiuser: c.user, password: c.password }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Tilopay login failed: ${res.status}`)
  const data = await res.json()
  if (!data?.access_token) throw new Error('Tilopay login: no access_token')
  return data.access_token as string
}

export interface TilopayPaymentInput {
  orderNumber: string
  amountCents: number
  redirectUrl: string
  buyerName: string
  buyerEmail: string
  buyerPhone?: string
  buyerCountry?: string
  returnData?: string
  /**
   * 1 (default) = auth+capture in one step (gift shop).
   * 0 = authorize only — checkout flow holds the amount, books the
   * appointment in Mindbody, then captures (or voids on slot loss).
   * The authorization auto-voids after ~5–7 days if never captured.
   */
  capture?: 0 | 1
}

/** Create a hosted-checkout payment; returns the URL to redirect the customer to. */
export async function createTilopayPayment(input: TilopayPaymentInput): Promise<string> {
  const c = creds()
  if (!c) throw new Error('Tilopay not configured')
  const token = await tilopayLogin()

  const [firstName, ...rest] = input.buyerName.trim().split(/\s+/)
  const lastName = rest.join(' ') || firstName

  const res = await fetch(`${TILOPAY_BASE}processPayment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      key: c.key,
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      orderNumber: input.orderNumber,
      capture: input.capture ?? 1,
      redirect: input.redirectUrl,
      billToFirstName: firstName,
      billToLastName: lastName,
      billToEmail: input.buyerEmail,
      billToTelephone: input.buyerPhone || '00000000',
      billToCountry: input.buyerCountry || 'PA',
      billToAddress: 'Panamá',
      billToAddress2: '',
      billToCity: 'Panamá',
      billToState: 'PA',
      billToZipPostCode: '0000',
      // Required by the API contract (tilopay.com/developers, verified 2026-11-07):
      // no card saving, the platform label Tilopay expects for direct API use,
      // and the current token format.
      subscription: '0',
      platform: 'api',
      token_version: 'v2',
      hashVersion: 'V2',
      ...(input.returnData ? { returnData: input.returnData } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Tilopay processPayment failed: ${res.status} ${text.slice(0, 300)}`)
  }
  const data = await res.json()
  if (!data?.url) throw new Error('Tilopay processPayment: no url in response')
  return data.url as string
}

// PHP http_build_query-compatible serialization (Tilopay computes the hash
// server-side with PHP): urlencoded k=v joined by &, spaces as +.
function phpHttpBuildQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(
      ([k, v]) =>
        `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, '+')}`
    )
    .join('&')
}

export interface TilopayCallbackParams {
  code?: string | null
  description?: string | null
  auth?: string | null
  order?: string | null
  tpt?: string | null
  crd?: string | null
  OrderHash?: string | null
  /** Our order_number as sent in processPayment */
  orderNumber: string
  amountCents: number
  buyerEmail: string
}

/**
 * The ways Tilopay may write an amount inside the hash it signs. It formats
 * like PHP's number_format($amount, 2), which groups thousands: $1,000 is
 * signed as "1,000.00", not "1000.00" (verified against a real callback on
 * 2026-12-02, order MO-0003FD). The plain form stays as a fallback; below
 * $1,000 the two are the same string.
 */
export function tilopaySignedAmounts(amountCents: number): string[] {
  const plain = (amountCents / 100).toFixed(2)
  const [whole, cents] = plain.split('.')
  const grouped = `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`
  return grouped === plain ? [plain] : [grouped, plain]
}

/**
 * Validate the OrderHash on the browser redirect. NEVER trust callback params
 * without this: OrderHash = HMAC-SHA256 over the PHP-serialized param set,
 * keyed with `orderId|apiKey|password`.
 */
export function verifyTilopayHash(p: TilopayCallbackParams): boolean {
  const c = creds()
  if (!c || !p.OrderHash || !p.tpt) return false

  const hashKey = `${p.tpt}|${c.key}|${c.password}`
  const received = Buffer.from(String(p.OrderHash), 'utf8')

  // Every form is a hash only the holder of the key can produce, so accepting
  // either one gives a forger nothing; rejecting the real one leaves a buyer
  // charged with no order.
  return tilopaySignedAmounts(p.amountCents).some((amount) => {
    const payload = phpHttpBuildQuery({
      api_Key: c.key,
      api_user: c.user,
      orderId: p.tpt as string,
      external_orden_id: p.orderNumber,
      amount,
      currency: 'USD',
      responseCode: p.code ?? '',
      auth: p.auth ?? '',
      email: p.buyerEmail,
    })
    const computed = Buffer.from(crypto.createHmac('sha256', hashKey).update(payload).digest('hex'), 'utf8')
    // timingSafeEqual throws on a length mismatch: a malformed hash is simply not equal.
    return computed.length === received.length && crypto.timingSafeEqual(computed, received)
  })
}

// ---- processModification: capture, refund, reversal --------------------------
//
// types: 1 = capture a prior authorization, 2 = refund, 3 = reversal/void.
//
// An HTTP 200 does not mean the change was made. Tilopay's documentation
// (procesos-operativos/process-modification and /errors, read on 2026-12-02):
//   approved   {"type":"100","ReasonCode":"1101","ReasonCodeDescription":"Transaccion aprobada",…}
//   rejected   {"type":"100","ReasonCode":"3","ReasonCodeDescription":"Invalid Retrieval reference number",…}
//   error      {"type":"400","message":"Order number: … does not exist"}   (type 300 or 400)
// and it warns that errors may come with HTTP 200 or with HTTP 4xx. Reading
// only the status made a rejected capture look charged and a rejected refund
// look refunded.
//
// No real answer of this endpoint had been seen when this was written, so the
// body is only believed when it speaks clearly: a rejection or an error fails
// the call; an answer in some other shape is read by its HTTP status, as
// before, and logged so the real shape shows up the first time it happens.

export type TilopayModificationVerdict = 'approved' | 'rejected' | 'unrecognized'

const MODIFICATION_APPROVED = '1101'

/** What the body of a processModification answer says about the change that was asked for. */
export function readTilopayModification(body: unknown): TilopayModificationVerdict {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'unrecognized'
  const b = body as Record<string, unknown>
  if (text(b.error)) return 'rejected'
  // "100" is "processed"; the error envelopes carry 300 or 400.
  if (Number(text(b.type)) >= 300) return 'rejected'
  const reason = text(b.ReasonCode)
  if (!reason) return 'unrecognized'
  if (reason === MODIFICATION_APPROVED) return 'approved'
  // An approval under a code other than the documented one: Tilopay's own
  // wording is believed before a change that went through is called a failure.
  const said = text(b.ReasonCodeDescription)
  const saysApproved = /aprobad|approved/i.test(said) && !/\bno\b|\bnot\b|rechaz|declin|deneg|denied/i.test(said)
  return saysApproved ? 'approved' : 'rejected'
}

const MODIFICATION_NAME = { 1: 'capture', 2: 'refund', 3: 'reversal' } as const

export interface TilopayModificationResult {
  /** Tilopay approved the change. */
  ok: boolean
  /** Tilopay's answer. When there was none, `{ error }` with the reason. */
  raw: unknown
  /**
   * Set when there was no answer from Tilopay to read:
   *  - 'not_sent': nothing was asked of it (no credentials, or the login did
   *    not go through). Nothing changed, and asking again is safe.
   *  - 'no_answer': the request went out and no answer came back. Tilopay may
   *    have done it, and it does not deduplicate: its guidance (reintentos
   *    seguros) is to look the order up before sending anything again.
   */
  unanswered?: 'not_sent' | 'no_answer'
}

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Never throws. These calls move money, so the caller always gets a result
 * to deal with; an exception here used to leave the order with no trace of
 * what happened, and to be retried blind.
 */
async function processModification(
  orderNumber: string,
  amountCents: number,
  type: 1 | 2 | 3
): Promise<TilopayModificationResult> {
  const what = `${MODIFICATION_NAME[type]} of ${orderNumber}`

  let key: string
  let token: string
  try {
    const c = creds()
    if (!c) throw new Error('Tilopay not configured')
    key = c.key
    token = await tilopayLogin()
  } catch (e) {
    console.error(`Tilopay could not be asked for the ${what}; nothing was sent:`, why(e))
    return { ok: false, raw: { error: why(e) }, unanswered: 'not_sent' }
  }

  // The answer is read inside the same try: the time limit also covers the
  // body, and a status line whose body never arrives says nothing about what
  // Tilopay did.
  let res: Response
  let text: string
  try {
    res = await fetch(`${TILOPAY_BASE}processModification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        orderNumber,
        key,
        amount: (amountCents / 100).toFixed(2),
        type,
        hashVersion: 'V2',
      }),
      signal: AbortSignal.timeout(MODIFICATION_TIMEOUT_MS),
    })
    text = await res.text()
  } catch (e) {
    console.error(`No answer from Tilopay to the ${what}; it may have been done:`, why(e))
    return { ok: false, raw: { error: why(e) }, unanswered: 'no_answer' }
  }
  let raw: unknown = null
  try {
    raw = JSON.parse(text)
  } catch {
    // Not JSON: read below as an answer in an unrecognized shape.
  }
  const verdict = readTilopayModification(raw)
  const ok = res.ok && verdict !== 'rejected'
  // Only Tilopay's answer is logged, never the request (it carries the key).
  const answer = (JSON.stringify(raw) ?? '').slice(0, 400)
  if (!ok) {
    console.error(`Tilopay did not approve the ${what} (HTTP ${res.status}):`, answer)
  } else if (verdict === 'unrecognized') {
    console.warn(
      `Tilopay answered the ${what} in a shape that is not the documented one; ` +
      `read as done from HTTP ${res.status}:`,
      answer
    )
  }
  return { ok, raw }
}

/** Capture a `capture: 0` authorization (amount ≤ authorized amount). `ok` is false when Tilopay rejects it, whatever the HTTP status. */
export function captureTilopayPayment(orderNumber: string, amountCents: number) {
  return processModification(orderNumber, amountCents, 1)
}

/** Void an uncaptured authorization (slot lost after retries — nothing charged). */
export function voidTilopayPayment(orderNumber: string, amountCents: number) {
  return processModification(orderNumber, amountCents, 3)
}

/** Refund (type 2) or same-day reversal (type 3). */
export function refundTilopayPayment(
  orderNumber: string,
  amountCents: number,
  type: 2 | 3 = 2
) {
  return processModification(orderNumber, amountCents, type)
}

// ---- /consult: Tilopay's own record of an order ----------------------------
//
// The browser redirect is not the only way to learn that a payment went
// through: POST /api/v1/consult answers for one order number, server to
// server, so it does not depend on the buyer coming back or on the signature.
// Contract checked on 2026-12-02 against tilopay.com/developers and against
// real answers for this account (there is no sandbox host: the account itself
// is switched to test mode, and `environment` says which one a row belongs to).

/** One row of a /consult answer, reduced to what the site acts on. */
export interface TilopayTransaction {
  /** Tilopay's transaction id (`id_tilopay`) — the `tpt` of the redirect. */
  id: string
  /** As Tilopay stores it: our order number behind a merchant prefix ("XXXXXXXXX-MO-0003FD"). */
  orderNumber: string
  /** null when the amount could not be read. */
  amountCents: number | null
  currency: string
  /** "1" = approved. Empty for a payment that was started and never completed. */
  code: string
  description: string
  auth: string | null
  /** "Capture" when the money was taken; anything else is not a completed charge. */
  capture: string
  /** First digits of the card, when Tilopay reports them (often empty). */
  cardPrefix: string | null
  last4: string | null
  /** "Test" | "Production" */
  environment: string
  /** "Payment" for the charge itself. */
  type: string
  date: string
  /**
   * The buyer's email as Tilopay holds it. Not always the one the site sent:
   * the buyer can change it on Tilopay's payment page, and the return is
   * signed for this one (see tilopayReturn.ts). Personal data: never logged.
   */
  email: string | null
}

/**
 * Cents from an amount as Tilopay writes it: "1000.00" in /consult, "1,000.00"
 * where it groups thousands. null for anything that is not a plain amount —
 * a caller comparing money must never work from a guess.
 */
export function tilopayAmountToCents(amount: unknown): number | null {
  if (typeof amount === 'number') {
    return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null
  }
  if (typeof amount !== 'string') return null
  const m = amount.trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/)
  if (!m) return null
  const whole = Number(m[1].replace(/,/g, ''))
  const cents = Number((m[2] ?? '').padEnd(2, '0'))
  return whole * 100 + cents
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** The transactions in a /consult answer; none when the order is unknown or the body is something else. */
export function parseTilopayConsult(body: unknown): TilopayTransaction[] {
  const rows = (body as { response?: unknown } | null)?.response
  if (!Array.isArray(rows)) return []
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map((r) => ({
      id: text(r.id_tilopay),
      orderNumber: text(r.orderNumber),
      amountCents: tilopayAmountToCents(r.amount),
      currency: text(r.currency).toUpperCase(),
      code: text(r.code),
      description: text(r.response),
      auth: text(r.auth) || null,
      capture: text(r.capture),
      cardPrefix: text(r.card) || null,
      last4: text(r.last) || null,
      environment: text(r.environment),
      type: text(r.type),
      date: text(r.date),
      // As Tilopay holds it, capitals included: it is what the return is signed for.
      email: typeof r.email === 'string' && r.email !== '' ? r.email : null,
    }))
}

export type TilopayConsultResult =
  | { ok: true; transactions: TilopayTransaction[] }
  /** Tilopay could not be asked, or did not answer the question: NOT the same as "not paid". */
  | { ok: false; error: string }

/**
 * Ask Tilopay what it has for one of our order numbers. An unknown order is a
 * successful answer with no transactions. Never throws.
 */
export async function consultTilopayOrder(orderNumber: string, token?: string): Promise<TilopayConsultResult> {
  try {
    const c = creds()
    if (!c) return { ok: false, error: 'Tilopay not configured' }
    const bearer = token ?? (await tilopayLogin())
    const res = await fetch(`${TILOPAY_BASE}consult`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ key: c.key, orderNumber, merchantId: '' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const body = (await res.json().catch(() => null)) as { type?: unknown; message?: unknown; response?: unknown } | null
    // Tilopay answers HTTP 200 for errors too: only a "200" envelope carrying a
    // list is an answer about the order.
    if (!body || text(body.type) !== '200' || !Array.isArray(body.response)) {
      return { ok: false, error: text(body?.message) || 'unexpected consult response' }
    }
    return { ok: true, transactions: parseTilopayConsult(body) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'consult failed' }
  }
}
