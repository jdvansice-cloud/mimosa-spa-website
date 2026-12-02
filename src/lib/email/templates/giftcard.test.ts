import { describe, it, expect } from 'vitest'
import { recipientGiftEmail } from './giftcard'

const gift = (over: Partial<Parameters<typeof recipientGiftEmail>[0]> = {}) =>
  recipientGiftEmail({
    locale: 'es',
    recipientName: 'Gaby Cambefort',
    buyerName: 'Juan David Vansice',
    amountLabel: '$100',
    itemName: 'Gift Card $100',
    message: null,
    giftUrl: 'https://www.mimosaretreat.com/gift/abc12345',
    ...over,
  })

describe('gift card email to the recipient', () => {
  // Seen on 2026-12-02 (MO-0003FE): two cards for the same person arrived with
  // the same subject, so Gmail stacked them as one conversation and the second
  // card was easy to miss.
  it('names the card in the subject', () => {
    expect(gift().subject).toBe('Juan David Vansice te envió un regalo de Mimosa Spa: Gift Card $100 🎁')
    expect(gift({ locale: 'en' }).subject).toBe('Juan David Vansice sent you a Mimosa Spa gift: Gift Card $100 🎁')
  })

  it('gives two different cards for the same person two different subjects', () => {
    const a = gift({ itemName: 'Gift Card $100', amountLabel: '$100' }).subject
    const b = gift({ itemName: 'Gift Card $50', amountLabel: '$50' }).subject
    expect(a).not.toBe(b)
  })

  it('keeps the subject on one line whatever the card is called', () => {
    expect(gift({ itemName: '  Masaje  Relajante\n60 min ' }).subject).toBe(
      'Juan David Vansice te envió un regalo de Mimosa Spa: Masaje Relajante 60 min 🎁'
    )
  })

  // The email shows no code; the code is on the card page behind the button.
  it('points to the code on the card instead of "this code"', () => {
    const es = gift().html
    expect(es).toContain('presenta el código de tu gift card al pagar en el spa')
    expect(es).not.toContain('este código')
    const en = gift({ locale: 'en' }).html
    expect(en).toContain("show your gift card's code when paying at the spa")
    expect(en).not.toContain('this code')
  })

  it('still shows the card, who sent it and the button to open it', () => {
    const { html } = gift({ message: 'Feliz cumpleaños' })
    expect(html).toContain('Gaby Cambefort')
    expect(html).toContain('Gift Card $100')
    expect(html).toContain('“Feliz cumpleaños”')
    expect(html).toContain('Juan David Vansice')
    expect(html).toContain('href="https://www.mimosaretreat.com/gift/abc12345"')
    expect(html).toContain('Ver mi gift card')
  })
})

// Owner, 2026-12-02: with more than one card, the person must be able to tell
// they are different cards and not the same one sent twice.
describe('gift card email when the same person gets several cards', () => {
  const first = gift({ position: { index: 1, total: 2 } })
  const second = gift({ position: { index: 2, total: 2 } })

  it('numbers the card in the subject, so two cards of the same name still differ', () => {
    expect(first.subject).toBe('Juan David Vansice te envió un regalo de Mimosa Spa: Gift Card $100 (1 de 2) 🎁')
    expect(second.subject).toBe('Juan David Vansice te envió un regalo de Mimosa Spa: Gift Card $100 (2 de 2) 🎁')
    expect(gift({ locale: 'en', position: { index: 1, total: 2 } }).subject).toBe(
      'Juan David Vansice sent you a Mimosa Spa gift: Gift Card $100 (1 of 2) 🎁'
    )
  })

  it('says in the email that there are several cards and which one this is', () => {
    expect(first.html).toContain('Gift card 1 de 2')
    expect(first.html).toContain('Recibiste 2 gift cards. Esta es la 1 de 2;')
    expect(first.html).toContain('cada una llega en su propio correo y tiene su propio código')
    expect(second.html).toContain('Gift card 2 de 2')
    const en = gift({ locale: 'en', position: { index: 2, total: 2 } }).html
    expect(en).toContain('Gift card 2 of 2')
    expect(en).toContain('You received 2 gift cards. This is 2 of 2;')
    expect(en).toContain('each one arrives in its own email and has its own code')
  })

  // Two cards for two people sent to one address (MO-0003FF, 2026-12-02): the
  // person named on the card did not receive two, the address did.
  it('does not tell one person they received the other person’s card', () => {
    const shared = gift({ recipientName: 'TT', position: { index: 1, total: 2, mixed: true } })
    expect(shared.subject).toContain('(1 de 2)')
    expect(shared.html).toContain('Gift card 1 de 2')
    expect(shared.html).toContain('A este correo llegaron 2 gift cards. Esta es la 1 de 2, para TT;')
    expect(shared.html).not.toContain('Recibiste')
    const en = gift({ locale: 'en', recipientName: 'TT', position: { index: 1, total: 2, mixed: true } }).html
    expect(en).toContain('This address received 2 gift cards. This is 1 of 2, for TT;')
    expect(en).not.toContain('You received')
  })

  it('says none of that for a single card', () => {
    const one = gift()
    expect(one.subject).not.toContain('(')
    expect(one.html).not.toContain(' de 1')
    expect(one.html).not.toContain('gift cards')
  })
})
