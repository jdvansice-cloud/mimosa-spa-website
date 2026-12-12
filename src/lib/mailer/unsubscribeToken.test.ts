import crypto from 'crypto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { signUnsubscribe, verifyUnsubscribe, unsubscribeUrl, unsubscribeHeaders } from './unsubscribeToken'

/** The token in a link or header. */
const tokenIn = (link: string) => new URL(link.replace(/^<|>$/g, '')).searchParams.get('t') ?? ''

describe('unsubscribe token', () => {
  beforeEach(() => vi.stubEnv('MAILER_SECRET', 'test-secret'))
  afterEach(() => vi.unstubAllEnvs())

  it('round-trips an address', () => {
    expect(verifyUnsubscribe(signUnsubscribe('ana@gmail.com'))).toBe('ana@gmail.com')
  })

  it('signs the normalized address', () => {
    expect(verifyUnsubscribe(signUnsubscribe(' Ana@Gmail.com '))).toBe('ana@gmail.com')
  })

  it('never carries the address: not as text, not in base64, not anywhere in its bytes', () => {
    const email = 'mariela.quintero@example.com'
    const token = signUnsubscribe(email)
    for (const form of [email, encodeURIComponent(email), Buffer.from(email).toString('base64url'), Buffer.from(email).toString('base64')]) {
      expect(token).not.toContain(form)
    }
    expect(Buffer.from(token, 'base64url').toString('latin1')).not.toContain(email)
    // Nor in the page link or the one-click header that carry it.
    expect(decodeURIComponent(unsubscribeUrl(email))).not.toContain(email)
    expect(decodeURIComponent(unsubscribeHeaders(email)['List-Unsubscribe'])).not.toContain(email)
    expect(unsubscribeUrl(email)).not.toContain(Buffer.from(email).toString('base64url'))
  })

  it('two tokens for one address differ (a fresh IV each) and both are valid', () => {
    const a = signUnsubscribe('ana@gmail.com')
    const b = signUnsubscribe('ana@gmail.com')
    expect(a).not.toBe(b)
    expect(verifyUnsubscribe(a)).toBe('ana@gmail.com')
    expect(verifyUnsubscribe(b)).toBe('ana@gmail.com')
  })

  it('rejects a token with any one byte changed (IV, address or tag)', () => {
    const raw = Buffer.from(signUnsubscribe('ana@gmail.com'), 'base64url')
    for (let i = 0; i < raw.length; i++) {
      const tampered = Buffer.from(raw)
      tampered[i] ^= 0x01
      expect(verifyUnsubscribe(tampered.toString('base64url'))).toBeNull()
    }
  })

  it('rejects a token with any one character changed, added or cut', () => {
    const token = signUnsubscribe('ana@gmail.com')
    for (let i = 0; i < token.length; i++) {
      const other = token[i] === 'A' ? 'B' : 'A'
      expect(verifyUnsubscribe(token.slice(0, i) + other + token.slice(i + 1))).toBeNull()
    }
    expect(verifyUnsubscribe(`${token}x`)).toBeNull()
    expect(verifyUnsubscribe(token.slice(0, -1))).toBeNull()
  })

  it('returns null for malformed tokens, and for the old readable format, without throwing', () => {
    const oldFormat = `${Buffer.from('ana@gmail.com').toString('base64url')}.0123456789abcdef`
    for (const t of ['', 'abc', '.', 'a.b', 'a.b.c', '!!!.0123456789abcdef', `${Buffer.from('ana@gmail.com').toString('base64url')}.short`, oldFormat, crypto.randomBytes(28).toString('base64url')]) {
      expect(verifyUnsubscribe(t)).toBeNull()
    }
    expect(verifyUnsubscribe(undefined as unknown as string)).toBeNull()
  })

  it('refuses to sign without a secret and verifies nothing', () => {
    const token = signUnsubscribe('ana@gmail.com')
    vi.stubEnv('MAILER_SECRET', '')
    expect(() => signUnsubscribe('ana@gmail.com')).toThrow()
    expect(verifyUnsubscribe(token)).toBeNull()
  })

  it('a token from another secret is not valid', () => {
    const token = signUnsubscribe('ana@gmail.com')
    vi.stubEnv('MAILER_SECRET', 'other')
    expect(verifyUnsubscribe(token)).toBeNull()
  })

  it('the key is derived from the secret, never the secret itself', () => {
    const secret = 'k'.repeat(32) // a secret that could be used as an AES-256 key as it is
    vi.stubEnv('MAILER_SECRET', secret)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(secret), iv)
    const body = Buffer.concat([cipher.update('ana@gmail.com', 'utf8'), cipher.final()])
    const withRawKey = Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url')
    expect(verifyUnsubscribe(withRawKey)).toBeNull()
    expect(verifyUnsubscribe(signUnsubscribe('ana@gmail.com'))).toBe('ana@gmail.com')
  })

  it('builds the page link and the one-click headers, each with a token for the address', () => {
    const url = unsubscribeUrl('ana@gmail.com')
    expect(url).toMatch(/^https:\/\/www\.mimosaretreat\.com\/es\/baja\?t=[A-Za-z0-9_-]+$/)
    expect(verifyUnsubscribe(tokenIn(url))).toBe('ana@gmail.com')
    const h = unsubscribeHeaders('ana@gmail.com')
    expect(h['List-Unsubscribe']).toMatch(/^<https:\/\/www\.mimosaretreat\.com\/api\/mailer\/unsubscribe\?t=[A-Za-z0-9_-]+>$/)
    expect(verifyUnsubscribe(tokenIn(h['List-Unsubscribe']))).toBe('ana@gmail.com')
    expect(h['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })
})
