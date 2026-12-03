import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fakeSupabase, type FakeRow } from '@/lib/testing/fakeSupabase'
import { checkPhoneCode, newPhoneCode } from './phoneCode'

const PHONE = '50766124546'
const NOW = new Date('2026-12-03T15:00:00.000Z')

let codes: FakeRow[]
const db = () => fakeSupabase({ phone_verifications: codes })

/** A code as send-otp stores it: sent a minute ago, good for ten minutes. */
function sent(code: string, over: FakeRow = {}): FakeRow {
  const row = {
    id: `code-${codes.length + 1}`,
    phone: PHONE,
    otp_code: code,
    used: false,
    attempts: 0,
    created_at: new Date(NOW.getTime() - 60_000).toISOString(),
    expires_at: new Date(NOW.getTime() + 9 * 60_000).toISOString(),
    ...over,
  }
  codes.push(row)
  return row
}

beforeEach(() => {
  codes = []
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('newPhoneCode', () => {
  it('is six digits', () => {
    for (let i = 0; i < 200; i++) expect(newPhoneCode()).toMatch(/^\d{6}$/)
  })

  // Math.random can be predicted from earlier outputs; a sign-in code must not be.
  it('does not come from Math.random', () => {
    const guessable = vi.spyOn(Math, 'random')

    newPhoneCode()

    expect(guessable).not.toHaveBeenCalled()
  })
})

describe('checkPhoneCode', () => {
  it('accepts the code that was sent to the phone, once', async () => {
    const row = sent('482913')

    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: true })
    expect(row).toMatchObject({ used: true, verified_at: NOW.toISOString() })
    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: false, reason: 'none' })
  })

  it('refuses a wrong code and leaves the right one usable', async () => {
    sent('482913')

    expect(await checkPhoneCode(db(), PHONE, '000000')).toEqual({ ok: false, reason: 'wrong' })
    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: true })
  })

  it('kills the code at the fifth wrong try: the right code no longer gets in', async () => {
    sent('482913')

    for (const guess of ['000001', '000002', '000003', '000004']) {
      expect(await checkPhoneCode(db(), PHONE, guess)).toEqual({ ok: false, reason: 'wrong' })
    }
    expect(await checkPhoneCode(db(), PHONE, '000005')).toEqual({ ok: false, reason: 'locked' })
    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: false, reason: 'none' })
  })

  // Codes asked for at the same moment can all be live. Without this, each
  // one in turn gave five more tries.
  it('kills every live code of the phone at the fifth wrong try, not only the newest', async () => {
    const older = sent('111111', { created_at: new Date(NOW.getTime() - 120_000).toISOString() })
    const newest = sent('222222')

    for (const guess of ['000001', '000002', '000003', '000004']) {
      expect(await checkPhoneCode(db(), PHONE, guess)).toEqual({ ok: false, reason: 'wrong' })
    }
    expect(await checkPhoneCode(db(), PHONE, '000005')).toEqual({ ok: false, reason: 'locked' })

    expect(newest.used).toBe(true)
    expect(older.used).toBe(true)
    expect(await checkPhoneCode(db(), PHONE, '111111')).toEqual({ ok: false, reason: 'none' })
  })

  it("leaves another phone's codes alone when it kills a phone's", async () => {
    const other = sent('333333', { phone: '50762223333' })
    sent('222222', { attempts: 5 })

    await checkPhoneCode(db(), PHONE, '000000')

    expect(other.used).toBe(false)
  })

  it('refuses a code that already has five tries on it', async () => {
    const row = sent('482913', { attempts: 5 })

    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: false, reason: 'locked' })
    expect(row.used).toBe(true)
  })

  it('refuses a code after its ten minutes', async () => {
    sent('482913', { expires_at: new Date(NOW.getTime() - 1000).toISOString() })

    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: false, reason: 'none' })
  })

  it("refuses another phone's code", async () => {
    sent('482913', { phone: '50762223333' })

    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: false, reason: 'none' })
  })

  it('goes by the newest code only', async () => {
    sent('111111', { created_at: new Date(NOW.getTime() - 120_000).toISOString() })
    sent('222222')

    expect(await checkPhoneCode(db(), PHONE, '111111')).toEqual({ ok: false, reason: 'wrong' })
    expect(await checkPhoneCode(db(), PHONE, '222222')).toEqual({ ok: true })
  })

  // The older link-based flow stores rows for the same phone with no code.
  it('ignores a row that holds no code', async () => {
    sent('482913', { created_at: new Date(NOW.getTime() - 120_000).toISOString() })
    sent('', { otp_code: null, token: 'a-verification-link' })

    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: true })
  })

  // Guesses sent at the same moment must not all be compared against the
  // code before any of them is counted.
  it('lets only one of two requests made at the same moment try the code', async () => {
    const row = sent('482913')

    const answers = await Promise.all([
      checkPhoneCode(db(), PHONE, '482913'),
      checkPhoneCode(db(), PHONE, '482913'),
    ])

    expect(answers).toEqual([{ ok: true }, { ok: false, reason: 'busy' }])
    expect(row.attempts).toBe(1)
  })

  it('counts every guess of a burst sent at the same moment', async () => {
    const row = sent('482913')
    const burst = ['000001', '000002', '000003', '000004', '000005', '000006', '000007', '000008']

    for (let round = 0; round < 5; round++) {
      await Promise.all(burst.map((guess) => checkPhoneCode(db(), PHONE, guess)))
    }

    expect(row).toMatchObject({ attempts: 5, used: true })
    expect(await checkPhoneCode(db(), PHONE, '482913')).toEqual({ ok: false, reason: 'none' })
  })

  it('answers that the database did not answer, and lets nobody in', async () => {
    sent('482913')
    const unreadable = fakeSupabase({ phone_verifications: codes }, { readFails: () => true })

    await expect(checkPhoneCode(unreadable, PHONE, '482913')).rejects.toThrow('the database did not answer')
  })
})
