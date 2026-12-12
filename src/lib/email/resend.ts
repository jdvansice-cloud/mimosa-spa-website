// Minimal Resend client via fetch — no SDK dependency.
// Inert until RESEND_API_KEY is set.

export function isEmailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY
}

// Three sender identities:
//  - purchases (buyer receipts, order emails)         → PURCHASE_EMAIL_FROM
//  - appointment notifications (conf/reminder/cancel) → BOOKING_EMAIL_FROM
//  - the electronic gift card itself, to the RECIPIENT → GIFTCARD_EMAIL_FROM
//    (its own identity so the person receiving it recognizes a gift)
const PURCHASE_FROM =
  process.env.PURCHASE_EMAIL_FROM || 'Mimosa Spa Retreat <compras@mimosaretreat.com>'
const BOOKING_FROM =
  process.env.BOOKING_EMAIL_FROM || 'Mimosa Spa Retreat <citas@mimosaretreat.com>'
const GIFT_FROM =
  process.env.GIFTCARD_EMAIL_FROM || 'Mimosa Spa Retreat <regalos@mimosaretreat.com>'
// Relationship emails (welcome, first-visit thanks, birthday) — warm identity
const RELATION_FROM =
  process.env.RELATION_EMAIL_FROM || 'Mimosa Spa Retreat <hola@mimosaretreat.com>'

// Offer / marketing emails (consented clients only) — own sending subdomain
const OFFER_FROM =
  process.env.MAILER_EMAIL_FROM || 'Mimosa Spa Retreat <hola@novedades.mimosaretreat.com>'

function offerReplyTo(): string | undefined {
  return process.env.MAILER_REPLY_TO || undefined
}

export async function sendEmail(input: {
  to: string
  subject: string
  html: string
  replyTo?: string
  /** Extra email headers (e.g. List-Unsubscribe); omitted from the request when not given */
  headers?: Record<string, string>
  /** 'purchase' (default) = receipts; 'booking' = appointments; 'gift' = the
   * gift card itself; 'relation' = welcome/birthday/thanks lifecycle emails;
   * 'offer' = marketing offers from the mailer */
  kind?: 'purchase' | 'booking' | 'gift' | 'relation' | 'offer'
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const key = process.env.RESEND_API_KEY
  if (!key) return { ok: false, error: 'RESEND_API_KEY not set' }

  const testPrefix = process.env.GIFTCARD_TEST_MODE === '1' ? '[TEST] ' : ''

  const replyTo = input.replyTo || (input.kind === 'offer' ? offerReplyTo() : undefined)

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from:
          input.kind === 'booking' ? BOOKING_FROM :
          input.kind === 'gift' ? GIFT_FROM :
          input.kind === 'relation' ? RELATION_FROM :
          input.kind === 'offer' ? OFFER_FROM :
          PURCHASE_FROM,
        to: [input.to],
        subject: testPrefix + input.subject,
        html: input.html,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
      }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: data?.message || `HTTP ${res.status}` }
    }
    return { ok: true, id: data?.id }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'send failed' }
  }
}

const BATCH_MAX = 100

/** Send up to 100 offer emails in one request. Ids come back in input order
 * (null for all on failure). Throws only when given more than 100 items. */
export async function sendEmailBatch(
  items: Array<{ to: string; subject: string; html: string; headers?: Record<string, string> }>,
): Promise<{ ok: boolean; ids: Array<string | null>; error?: string }> {
  if (items.length > BATCH_MAX) {
    throw new Error(`sendEmailBatch: at most ${BATCH_MAX} items per call`)
  }
  if (items.length === 0) return { ok: true, ids: [] }
  const none = items.map(() => null)

  const key = process.env.RESEND_API_KEY
  if (!key) return { ok: false, ids: none, error: 'RESEND_API_KEY not set' }

  const testPrefix = process.env.GIFTCARD_TEST_MODE === '1' ? '[TEST] ' : ''
  const replyTo = offerReplyTo()

  try {
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        items.map(it => ({
          from: OFFER_FROM,
          to: [it.to],
          subject: testPrefix + it.subject,
          html: it.html,
          ...(replyTo ? { reply_to: replyTo } : {}),
          ...(it.headers && Object.keys(it.headers).length ? { headers: it.headers } : {}),
        })),
      ),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, ids: none, error: data?.message || `HTTP ${res.status}` }
    }
    const rows: Array<{ id?: string }> = Array.isArray(data?.data) ? data.data : []
    return { ok: true, ids: items.map((_, i) => rows[i]?.id ?? null) }
  } catch (e) {
    return { ok: false, ids: none, error: e instanceof Error ? e.message : 'send failed' }
  }
}
