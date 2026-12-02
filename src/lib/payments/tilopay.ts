import crypto from 'crypto'

// Tilopay hosted-checkout client (https://app.tilopay.com/api/v1/).
// Inert until TILOPAY_API_KEY / TILOPAY_API_USER / TILOPAY_PASSWORD are set.

const TILOPAY_BASE = process.env.TILOPAY_API_URL || 'https://app.tilopay.com/api/v1/'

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

async function tilopayLogin(): Promise<string> {
  const c = creds()
  if (!c) throw new Error('Tilopay not configured')
  const res = await fetch(`${TILOPAY_BASE}login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiuser: c.user, password: c.password }),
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

// processModification types: 1 = capture a prior authorization,
// 2 = refund, 3 = reversal/void.
async function processModification(
  orderNumber: string,
  amountCents: number,
  type: 1 | 2 | 3
): Promise<{ ok: boolean; raw: unknown }> {
  const c = creds()
  if (!c) throw new Error('Tilopay not configured')
  const token = await tilopayLogin()

  const res = await fetch(`${TILOPAY_BASE}processModification`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      orderNumber,
      key: c.key,
      amount: (amountCents / 100).toFixed(2),
      type,
      hashVersion: 'V2',
    }),
  })
  const raw = await res.json().catch(() => null)
  return { ok: res.ok, raw }
}

/** Capture a `capture: 0` authorization (amount ≤ authorized amount). */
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
