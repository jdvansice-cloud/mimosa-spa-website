import { describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeRow } from '@/lib/testing/fakeSupabase'
import { checkOffer, isLinkOnlyRefusal, linkOnlyRefusalText, markOfferUsed, newPersonalCode, offerRefusalText } from './offers'

const offer = (over: FakeRow = {}): FakeRow => ({
  code: 'ABC234',
  kind: 'campaign',
  flow: null,
  offer_name: 'Masaje 20% menos',
  weekdays: [1, 2, 3, 4],
  valid_until: '2026-12-31',
  first_visit_only: false,
  promotion_id: 'promo-1',
  client_id: null,
  active: true,
  ...over,
})
const never = async () => {
  throw new Error('hasEarlierVisit should not be called')
}
const ask = (db: ReturnType<typeof fakeSupabase>, over: Partial<Parameters<typeof checkOffer>[1]> = {}) =>
  checkOffer(db, { code: 'ABC234', clientId: '1', appointmentDate: '2026-12-17', hasEarlierVisit: never, ...over })

describe('newPersonalCode', () => {
  it('makes 6 characters from the safe alphabet', () => {
    for (let i = 0; i < 50; i++) expect(newPersonalCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
  })
  it('uses the given random source', () => {
    expect(newPersonalCode(() => 0)).toBe('AAAAAA')
  })
})

describe('checkOffer', () => {
  it('accepts a Thursday on a Mon-Thu offer, trimming and upper-casing the code', async () => {
    const db = fakeSupabase({ email_offers: [offer()], email_offer_uses: [] })
    expect(await ask(db, { code: ' abc234 ' })).toEqual({ ok: true, code: 'ABC234', offerName: 'Masaje 20% menos', promotionId: 'promo-1' })
  })
  it('refuses a Friday with the offer weekdays', async () => {
    const db = fakeSupabase({ email_offers: [offer()], email_offer_uses: [] })
    expect(await ask(db, { appointmentDate: '2026-12-18' })).toEqual({ ok: false, reason: 'weekday', weekdays: [1, 2, 3, 4] })
  })
  it('refuses an unknown code and an inactive one', async () => {
    const db = fakeSupabase({ email_offers: [offer({ active: false })], email_offer_uses: [] })
    expect(await ask(db, { code: 'ZZZZZZ' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await ask(db)).toEqual({ ok: false, reason: 'inactive' })
  })
  it('valid_until is inclusive; the day after is expired', async () => {
    const db = fakeSupabase({ email_offers: [offer({ valid_until: '2026-12-17' })], email_offer_uses: [] })
    expect((await ask(db, { appointmentDate: '2026-12-17' })).ok).toBe(true)
    expect(await ask(db, { appointmentDate: '2026-12-18' })).toEqual({ ok: false, reason: 'expired' })
  })
  it('a campaign code is used once per client', async () => {
    const db = fakeSupabase({ email_offers: [offer()], email_offer_uses: [{ code: 'ABC234', client_id: '1' }] })
    expect(await ask(db, { clientId: '1' })).toEqual({ ok: false, reason: 'used' })
    expect((await ask(db, { clientId: '2' })).ok).toBe(true)
  })
  it("a personal code is not found for another client", async () => {
    const db = fakeSupabase({ email_offers: [offer({ kind: 'personal', client_id: '1' })], email_offer_uses: [] })
    expect((await ask(db, { clientId: '1' })).ok).toBe(true)
    expect(await ask(db, { clientId: '2' })).toEqual({ ok: false, reason: 'not_found' })
  })
  it('another client never learns a personal code exists (expired or wrong weekday)', async () => {
    const expired = fakeSupabase({ email_offers: [offer({ kind: 'personal', client_id: '1', valid_until: '2026-12-01' })], email_offer_uses: [] })
    expect(await ask(expired, { clientId: '2' })).toEqual({ ok: false, reason: 'not_found' })
    const friday = fakeSupabase({ email_offers: [offer({ kind: 'personal', client_id: '1' })], email_offer_uses: [] })
    expect(await ask(friday, { clientId: '2', appointmentDate: '2026-12-18' })).toEqual({ ok: false, reason: 'not_found' })
    const inactive = fakeSupabase({ email_offers: [offer({ kind: 'personal', client_id: '1', active: false })], email_offer_uses: [] })
    expect(await ask(inactive, { clientId: '2' })).toEqual({ ok: false, reason: 'not_found' })
  })
  it('first-visit-only asks hasEarlierVisit, and only then', async () => {
    const db = fakeSupabase({ email_offers: [offer({ first_visit_only: true })], email_offer_uses: [] })
    const earlier = vi.fn(async () => true)
    expect(await ask(db, { hasEarlierVisit: earlier })).toEqual({ ok: false, reason: 'not_first_visit' })
    expect(earlier).toHaveBeenCalledTimes(1)
    expect((await ask(db, { hasEarlierVisit: async () => false })).ok).toBe(true)
    const plain = fakeSupabase({ email_offers: [offer()], email_offer_uses: [] })
    const spy = vi.fn(async () => true)
    await ask(plain, { hasEarlierVisit: spy })
    expect(spy).not.toHaveBeenCalled()
  })
  it('throws when the database cannot be read', async () => {
    const db = fakeSupabase({ email_offers: [offer()] }, { readFails: () => true })
    await expect(ask(db)).rejects.toThrow()
  })
})

describe('markOfferUsed', () => {
  it('records the use, and a second call does not fail', async () => {
    const tables = { email_offers: [offer()], email_offer_uses: [] as FakeRow[] }
    const db = fakeSupabase(tables)
    await markOfferUsed(db, { code: 'abc234', clientId: '1', appointmentId: 55 })
    await markOfferUsed(db, { code: 'ABC234', clientId: '1', appointmentId: 56 })
    expect(tables.email_offer_uses).toHaveLength(1)
    expect(tables.email_offer_uses[0]).toMatchObject({ code: 'ABC234', client_id: '1' })
  })
  it('throws on a database error', async () => {
    const db = fakeSupabase({ email_offer_uses: [] }, { writeFails: () => true })
    await expect(markOfferUsed(db, { code: 'ABC234', clientId: '1', appointmentId: null })).rejects.toThrow()
  })
})

describe('offerRefusalText', () => {
  it('Spanish texts', () => {
    expect(offerRefusalText('weekday', false)).toBe('Tu oferta aplica de lunes a jueves. Elige otro día para usarla.')
    expect(offerRefusalText('weekday', false, [1, 2, 3, 4])).toBe('Tu oferta aplica de lunes a jueves. Elige otro día para usarla.')
    expect(offerRefusalText('expired', false)).toBe('Esta oferta ya venció.')
    expect(offerRefusalText('used', false)).toBe('Ya usaste esta oferta.')
    expect(offerRefusalText('not_first_visit', false)).toBe('Esta oferta es para tu primera visita a Mimosa.')
    expect(offerRefusalText('not_found', false)).toBe('Este código de oferta no es válido.')
    expect(offerRefusalText('inactive', false)).toBe('Este código de oferta no es válido.')
  })
  it('English texts', () => {
    expect(offerRefusalText('weekday', true)).toBe('Your offer is valid Monday to Thursday. Pick another day to use it.')
    expect(offerRefusalText('expired', true)).toBe('This offer has expired.')
    expect(offerRefusalText('used', true)).toBe("You've already used this offer.")
    expect(offerRefusalText('not_first_visit', true)).toBe('This offer is for your first visit to Mimosa.')
    expect(offerRefusalText('not_found', true)).toBe("This offer code isn't valid.")
  })
  it('names the days when the set is not Mon-Thu', () => {
    expect(offerRefusalText('weekday', false, [1, 2, 3])).toBe('Tu oferta aplica los lunes, martes y miércoles. Elige otro día para usarla.')
    expect(offerRefusalText('weekday', true, [1, 2, 3])).toBe('Your offer is valid on Mondays, Tuesdays and Wednesdays. Pick another day to use it.')
  })
})

describe('linkOnlyRefusalText (a link-only promotion refused at booking)', () => {
  it('a code refused for its own reason keeps that reason\'s text', () => {
    expect(linkOnlyRefusalText('not_first_visit', false)).toBe('Esta oferta es para tu primera visita a Mimosa.')
    expect(linkOnlyRefusalText('used', true)).toBe("You've already used this offer.")
    expect(linkOnlyRefusalText('weekday', false, [1, 2, 3])).toBe('Tu oferta aplica los lunes, martes y miércoles. Elige otro día para usarla.')
  })
  it('no code, or one for another promotion: the promotion needs its link', () => {
    expect(linkOnlyRefusalText('needs_link', false)).toBe('Esta promoción solo se reserva desde el enlace de su correo, con su código.')
    expect(linkOnlyRefusalText('needs_link', true)).toBe('This promotion can only be booked from the link in its email, with its code.')
  })
  it('a check that could not be made asks to try again', () => {
    expect(linkOnlyRefusalText('unavailable', false)).toBe('No pudimos verificar tu oferta. Intenta de nuevo.')
    expect(linkOnlyRefusalText('unavailable', true)).toBe('We could not check your offer. Please try again.')
  })
  it('knows its reasons and nothing else', () => {
    for (const r of ['not_found', 'inactive', 'expired', 'weekday', 'used', 'not_first_visit', 'needs_link', 'unavailable'])
      expect(isLinkOnlyRefusal(r)).toBe(true)
    for (const r of ['peak_day', '', null, 1, undefined]) expect(isLinkOnlyRefusal(r)).toBe(false)
  })
})
