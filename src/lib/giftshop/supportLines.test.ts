import { describe, it, expect } from 'vitest'
import { cardSupportLines, showsOrderBranch } from './supportLines'

// What the desk that only looks at the online sales reads under a card, to
// answer a customer who calls: when it was bought and paid, who bought it, who
// it is for, and where and whether the gift was sent.

const card = (over: Record<string, unknown> = {}) => ({
  // 9:30 p. m. of 6 December in Panama (the 7th in UTC).
  created_at: '2026-12-07T02:30:00.000Z',
  paid_at: '2026-12-07T02:31:00.000Z',
  buyer_name: 'Ana Pérez',
  buyer_email: 'ana@example.com',
  buyer_phone: '50761112222',
  recipient_name: 'Luis Gómez',
  recipient_email: 'luis@example.com',
  recipient_phone: '50763334444',
  email_sent_at: '2026-12-07T02:32:00.000Z',
  scheduled_send_at: null,
  delivery_whatsapp: false,
  whatsapp_sent_at: null,
  whatsapp_error: null,
  ...over,
})
const line = (lines: ReturnType<typeof cardSupportLines>, label: string) => lines.find((l) => l.label === label)

describe('cardSupportLines', () => {
  it('says when the card was bought and paid, in the time of Panama', () => {
    const lines = cardSupportLines(card())

    expect(line(lines, 'Compra')?.text).toMatch(/^6 dic 2026, 9:30/)
    expect(line(lines, 'Pago')?.text).toMatch(/^6 dic 2026, 9:31/)
  })

  it('says a card nobody paid for has no confirmed payment', () => {
    expect(line(cardSupportLines(card({ paid_at: null })), 'Pago')?.text).toBe('Sin pago confirmado')
  })

  it('gives the name, email and phone of the buyer and of the recipient', () => {
    const lines = cardSupportLines(card())

    expect(line(lines, 'Compró')?.text).toBe('Ana Pérez · ana@example.com · 50761112222')
    expect(line(lines, 'Para')?.text).toBe('Luis Gómez · luis@example.com · 50763334444')
  })

  it('leaves out what the purchase does not hold, without a stray separator', () => {
    const lines = cardSupportLines(card({ buyer_name: null, buyer_phone: null, recipient_email: null, recipient_phone: '' }))

    expect(line(lines, 'Compró')?.text).toBe('ana@example.com')
    expect(line(lines, 'Para')?.text).toBe('Luis Gómez')
  })

  it('says when the email went', () => {
    const delivery = line(cardSupportLines(card()), 'Entrega')

    expect(delivery?.text).toMatch(/^Correo enviado el 6 dic 2026, 9:32/)
    expect(delivery?.alert).toBe(false)
  })

  it('says a gift waiting for its day is scheduled, with the day', () => {
    const delivery = line(
      cardSupportLines(card({ email_sent_at: null, scheduled_send_at: '2099-12-24T14:00:00.000Z' })),
      'Entrega'
    )

    expect(delivery?.text).toBe('Correo programado para el 24 dic 2099')
  })

  it('says an email that has not gone, with no day to wait for, is not sent yet', () => {
    expect(line(cardSupportLines(card({ email_sent_at: null })), 'Entrega')?.text).toBe('Correo sin enviar')
    // Its day has passed and it still has not gone: not "scheduled" any more.
    expect(
      line(cardSupportLines(card({ email_sent_at: null, scheduled_send_at: '2020-01-01T14:00:00.000Z' })), 'Entrega')?.text
    ).toBe('Correo sin enviar')
  })

  it('adds what became of the WhatsApp, in words', () => {
    const delivered = card({
      delivery_whatsapp: true, whatsapp_sent_at: '2026-12-07T02:32:00.000Z', whatsapp_delivered_at: '2026-12-07T02:33:00.000Z',
    })

    expect(line(cardSupportLines(delivered), 'Entrega')?.text).toMatch(/^Correo enviado el .+ · WhatsApp entregado$/)
  })

  it('marks the delivery when the WhatsApp did not arrive, with the reason', () => {
    const failed = card({ delivery_whatsapp: true, whatsapp_error: 'not delivered' })

    const delivery = line(cardSupportLines(failed), 'Entrega')

    expect(delivery?.text).toMatch(/ · WhatsApp no entregado: WhatsApp no pudo entregarlo$/)
    expect(delivery?.alert).toBe(true)
  })
})

// "CDE" / "SFC" under an order: for a card bought alone it is only where the
// sale was recorded, which the desk that only looks is not shown. With an
// appointment it is where the treatment is given, which a customer asks about.
describe('showsOrderBranch', () => {
  const cardAlone = { items: [{ appointment_start: null }] }
  const withAppointment = { items: [{ appointment_start: null }, { appointment_start: '2026-12-20T15:00:00.000Z' }] }

  it('shows it to a full admin and to the desk of the shop branch, as before', () => {
    for (const access of ['full', 'branch'] as const) {
      expect(showsOrderBranch(access, cardAlone)).toBe(true)
      expect(showsOrderBranch(access, withAppointment)).toBe(true)
    }
  })

  it('does not show the desk that only looks where a card bought alone was recorded', () => {
    expect(showsOrderBranch('view', cardAlone)).toBe(false)
  })

  it('shows that desk the branch of an order with an appointment', () => {
    expect(showsOrderBranch('view', withAppointment)).toBe(true)
  })
})
