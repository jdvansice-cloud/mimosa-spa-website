import crypto from 'crypto'
import { createClient } from '@supabase/supabase-js'
import { normalizeEmail, recordConsent } from './consent'

// The signed "Darme de baja" link every marketing email carries. The token is
// `${base64url(email)}.${hmac16}`; the HMAC is over the normalized address,
// keyed by MAILER_SECRET. There is no default key: without the secret nothing
// can be signed and nothing verifies.

const SITE = 'https://www.mimosaretreat.com'

function mac(email: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(email).digest('hex').slice(0, 16)
}

export function signUnsubscribe(email: string): string {
  const secret = process.env.MAILER_SECRET
  if (!secret) throw new Error('signUnsubscribe: MAILER_SECRET is not set')
  const normalized = normalizeEmail(email)
  if (!normalized) throw new Error('signUnsubscribe: not a usable email address')
  return `${Buffer.from(normalized, 'utf8').toString('base64url')}.${mac(normalized, secret)}`
}

/** The address the token was signed for, or null for anything not valid. Never throws. */
export function verifyUnsubscribe(token: string): string | null {
  try {
    const secret = process.env.MAILER_SECRET
    if (!secret || typeof token !== 'string') return null
    const parts = token.split('.')
    if (parts.length !== 2) return null
    const [body, given] = parts
    if (!body || given.length !== 16) return null
    const email = normalizeEmail(Buffer.from(body, 'base64url').toString('utf8'))
    if (!email) return null
    const expected = Buffer.from(mac(email, secret))
    const actual = Buffer.from(given)
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null
    return email
  } catch {
    return null
  }
}

export function unsubscribeUrl(email: string): string {
  return `${SITE}/es/baja?t=${signUnsubscribe(email)}`
}

export function unsubscribeHeaders(email: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${SITE}/api/mailer/unsubscribe?t=${signUnsubscribe(email)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}

/** Records a "no" for the address in the token. 'invalid' for a bad token; throws if the write fails. */
export async function unsubscribeByToken(token: string | null | undefined): Promise<'done' | 'invalid'> {
  const email = verifyUnsubscribe(token ?? '')
  if (!email) return 'invalid'
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  await recordConsent(db, { email, clientId: null, status: 'no', source: 'unsubscribe' })
  return 'done'
}
