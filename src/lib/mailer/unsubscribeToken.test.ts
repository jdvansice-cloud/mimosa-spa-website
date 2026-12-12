import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { signUnsubscribe, verifyUnsubscribe, unsubscribeUrl, unsubscribeHeaders } from './unsubscribeToken'

describe('unsubscribe token', () => {
  beforeEach(() => vi.stubEnv('MAILER_SECRET', 'test-secret'))
  afterEach(() => vi.unstubAllEnvs())

  it('round-trips an address', () => {
    expect(verifyUnsubscribe(signUnsubscribe('ana@gmail.com'))).toBe('ana@gmail.com')
  })

  it('signs the normalized address', () => {
    expect(signUnsubscribe(' Ana@Gmail.com ')).toBe(signUnsubscribe('ana@gmail.com'))
    expect(verifyUnsubscribe(signUnsubscribe(' Ana@Gmail.com '))).toBe('ana@gmail.com')
  })

  it('rejects a token with one character changed', () => {
    const token = signUnsubscribe('ana@gmail.com')
    const last = token.slice(-1)
    const tampered = token.slice(0, -1) + (last === 'a' ? 'b' : 'a')
    expect(verifyUnsubscribe(tampered)).toBeNull()
    const [body, mac] = token.split('.')
    const other = Buffer.from('eva@gmail.com').toString('base64url')
    expect(verifyUnsubscribe(`${other}.${mac}`)).toBeNull()
    expect(body).not.toBe(other)
  })

  it('returns null for malformed tokens without throwing', () => {
    for (const t of ['', 'abc', '.', 'a.b', 'a.b.c', '!!!.0123456789abcdef', `${Buffer.from('ana@gmail.com').toString('base64url')}.short`]) {
      expect(verifyUnsubscribe(t)).toBeNull()
    }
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

  it('builds the page link and the one-click headers', () => {
    const token = signUnsubscribe('ana@gmail.com')
    expect(unsubscribeUrl('ana@gmail.com')).toBe(`https://www.mimosaretreat.com/es/baja?t=${token}`)
    const h = unsubscribeHeaders('ana@gmail.com')
    expect(h['List-Unsubscribe']).toBe(`<https://www.mimosaretreat.com/api/mailer/unsubscribe?t=${token}>`)
    expect(h['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })
})
