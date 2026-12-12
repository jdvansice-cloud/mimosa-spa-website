import crypto from 'crypto'
import { createClient } from '@supabase/supabase-js'
import { normalizeEmail, recordConsent } from './consent'

// The "Darme de baja" link every marketing email carries, and the one-click
// List-Unsubscribe URL. The token is the normalized address encrypted with
// AES-256-GCM: base64url(iv | ciphertext | tag), a random 12-byte IV per token
// and a 16-byte tag. No address can be read from the link or from a request
// log that records it (the owner's rule: no address in logs). The key is
// derived from MAILER_SECRET (HKDF-SHA256 under a fixed label), never the
// secret itself. Checked offline: any change to the token fails the tag.
// There is no default key: without the secret nothing can be made and
// nothing verifies. MAILER_SECRET must never change once emails are out:
// every link already sent would stop working.

const SITE = 'https://www.mimosaretreat.com'
const KEY_LABEL = 'mimosa-mailer-unsubscribe-token-v1'
const IV_BYTES = 12
const TAG_BYTES = 16
const BASE64URL = /^[A-Za-z0-9_-]+$/

function keyFrom(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.alloc(0), KEY_LABEL, 32))
}

export function signUnsubscribe(email: string): string {
  const secret = process.env.MAILER_SECRET
  if (!secret) throw new Error('signUnsubscribe: MAILER_SECRET is not set')
  const normalized = normalizeEmail(email)
  if (!normalized) throw new Error('signUnsubscribe: not a usable email address')
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(secret), iv, { authTagLength: TAG_BYTES })
  const body = Buffer.concat([cipher.update(normalized, 'utf8'), cipher.final()])
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url')
}

/** The address the token was made for, or null for anything not valid. Never throws. */
export function verifyUnsubscribe(token: string): string | null {
  try {
    const secret = process.env.MAILER_SECRET
    if (!secret || typeof token !== 'string' || !BASE64URL.test(token)) return null
    const raw = Buffer.from(token, 'base64url')
    // Only the exact text that was made: a character whose unused bits differ decodes the same.
    if (raw.length <= IV_BYTES + TAG_BYTES || raw.toString('base64url') !== token) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(secret), raw.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    })
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES))
    const plain = Buffer.concat([decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)), decipher.final()]).toString('utf8')
    const email = normalizeEmail(plain)
    return email && email === plain ? email : null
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
