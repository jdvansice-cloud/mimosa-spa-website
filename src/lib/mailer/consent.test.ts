import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { normalizeEmail, latestConsent, recordConsent, CONSENT_WORDING } from './consent'

describe('consent store', () => {
  it('normalizes case and spaces', () => {
    expect(normalizeEmail(' Ana@Gmail.com ')).toBe('ana@gmail.com')
    expect(normalizeEmail('no-at-sign')).toBeNull()
    expect(normalizeEmail('')).toBeNull()
    expect(normalizeEmail(null)).toBeNull()
  })
  it('the latest row per email wins', async () => {
    const db = fakeSupabase({ email_consents: [
      { email: 'ana@gmail.com', status: 'yes', at: '2026-12-01T10:00:00Z' },
      { email: 'ana@gmail.com', status: 'no', at: '2026-12-05T10:00:00Z' },
      { email: 'leo@gmail.com', status: 'yes', at: '2026-12-02T10:00:00Z' } ] })
    const m = await latestConsent(db, ['ANA@gmail.com ', 'leo@gmail.com', 'new@x.com', 'bad'])
    expect(m.get('ana@gmail.com')).toBe('no')
    expect(m.get('leo@gmail.com')).toBe('yes')
    expect(m.has('new@x.com')).toBe(false)
    expect(m.size).toBe(2)
  })
  it('reads more than 500 addresses in chunks', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ email: `u${i}@x.com`, status: 'yes', at: '2026-12-01T10:00:00Z' }))
    const m = await latestConsent(fakeSupabase({ email_consents: rows }), rows.map((r) => r.email))
    expect(m.size).toBe(1200)
  })
  it('recordConsent stores the normalized address', async () => {
    const tables: FakeTables = { email_consents: [] }
    await recordConsent(fakeSupabase(tables), { email: ' Ana@Gmail.com ', clientId: '42', status: 'yes', source: 'signin', wording: CONSENT_WORDING.es })
    expect(tables.email_consents).toHaveLength(1)
    expect(tables.email_consents[0]).toMatchObject({ email: 'ana@gmail.com', client_id: '42', status: 'yes', source: 'signin', wording: CONSENT_WORDING.es })
  })
  it('recordConsent refuses an unusable address and writes nothing', async () => {
    const tables: FakeTables = { email_consents: [] }
    await expect(recordConsent(fakeSupabase(tables), { email: 'nope', clientId: null, status: 'no', source: 'admin' })).rejects.toThrow()
    expect(tables.email_consents).toHaveLength(0)
  })
  it('recordConsent throws when the database refuses', async () => {
    const db = fakeSupabase({ email_consents: [] }, { writeFails: () => true })
    await expect(recordConsent(db, { email: 'a@b.com', clientId: null, status: 'no', source: 'admin' })).rejects.toThrow()
  })
})
