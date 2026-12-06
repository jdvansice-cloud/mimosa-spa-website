import { describe, it, expect, vi, beforeEach } from 'vitest'

const mail = vi.hoisted(() => ({
  sent: [] as Array<{ to: string; subject: string; html: string; kind?: string }>,
  answer: { ok: true } as { ok: boolean; error?: string },
}))
vi.mock('@/lib/email/resend', () => ({
  isEmailConfigured: () => true,
  sendEmail: async (m: { to: string; subject: string; html: string; kind?: string }) => {
    mail.sent.push(m)
    return mail.answer
  },
}))

import { pickupReadyEmail, pickupSpaDetails, sendPickupReadyEmail } from './pickupReady'

const base = {
  to: 'ana@example.com',
  buyerName: 'Ana <b>',
  branchName: 'Mimosa Spa | Costa del Este',
  branchAddress: 'Star Plaza, frente al Riba Smith',
  branchHours: 'Lunes a viernes, 9:00 AM a 8:00 PM',
  orderNumber: 'MO-000123',
  locale: 'es',
}

beforeEach(() => {
  mail.sent = []
  mail.answer = { ok: true }
})

describe('pickupReadyEmail', () => {
  it('tells the buyer in Spanish where and when, with the order number', () => {
    const m = pickupReadyEmail(base)
    expect(m.subject).toBe('Tu gift card está lista para recoger en Mimosa Spa | Costa del Este')
    expect(m.html).toContain('Star Plaza, frente al Riba Smith')
    expect(m.html).toContain('Lunes a viernes, 9:00 AM a 8:00 PM')
    expect(m.html).toContain('MO-000123')
    expect(m.html).toContain('Ana &lt;b&gt;')
    expect(m.html).not.toContain('Ana <b>')
  })

  it('speaks English to an English buyer', () => {
    const m = pickupReadyEmail({ ...base, locale: 'en' })
    expect(m.subject).toBe('Your gift card is ready for pick-up at Mimosa Spa | Costa del Este')
    expect(m.html).toContain('MO-000123')
  })

  it('leaves out the address and hours lines when there are none', () => {
    const m = pickupReadyEmail({ ...base, branchAddress: null, branchHours: null })
    expect(m.html).not.toContain('null')
    expect(m.html).toContain('MO-000123')
  })
})

describe('sendPickupReadyEmail', () => {
  it('sends one purchase email to the given address', async () => {
    const res = await sendPickupReadyEmail(base)
    expect(res.ok).toBe(true)
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0].to).toBe('ana@example.com')
    expect(mail.sent[0].kind).toBe('purchase')
  })

  it('answers not ok when the mail service refuses it', async () => {
    mail.answer = { ok: false, error: 'down' }
    expect((await sendPickupReadyEmail(base)).ok).toBe(false)
  })
})

describe('pickupSpaDetails', () => {
  const hours = { weekday_open: '09:00:00', weekday_close: '20:00', weekend_open: '10:00', weekend_close: '18:00' }

  it('takes the address of the Mindbody location from the site texts, and the site hours', () => {
    const es = pickupSpaDetails(1, 'es', hours)
    expect(es.address).toBe('Star Plaza, frente al Riba Smith')
    expect(es.hours).toBe('Lunes a viernes, 9:00 AM a 8:00 PM · Sábado y domingo, 10:00 AM a 6:00 PM')
    const en = pickupSpaDetails(2, 'en', hours)
    expect(en.address).toBe('Calle 74E, next to Delta on Calle 50')
    expect(en.hours).toBe('Monday to Friday, 9:00 AM to 8:00 PM · Saturday and Sunday, 10:00 AM to 6:00 PM')
  })

  it('writes noon and the hours around midnight the way a clock reads them', () => {
    const odd = { weekday_open: '00:30', weekday_close: '12:00', weekend_open: '12:15:00', weekend_close: '23:45' }
    expect(pickupSpaDetails(1, 'es', odd).hours).toBe('Lunes a viernes, 12:30 AM a 12:00 PM · Sábado y domingo, 12:15 PM a 11:45 PM')
  })

  it('gives the usual hours when a setting is missing or cannot be read as a time', () => {
    const usual = 'Lunes a viernes, 9:00 AM a 8:00 PM · Sábado y domingo, 9:00 AM a 6:00 PM'
    expect(pickupSpaDetails(1, 'es', {}).hours).toBe(usual)
    expect(pickupSpaDetails(1, 'es', { weekday_open: 'temprano', weekend_close: '' }).hours).toBe(usual)
  })

  it('has no address for a location the site does not describe', () => {
    expect(pickupSpaDetails(99, 'es', hours).address).toBeNull()
    expect(pickupSpaDetails(null, 'es', hours).address).toBeNull()
  })
})
