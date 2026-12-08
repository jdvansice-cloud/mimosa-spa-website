import { describe, it, expect } from 'vitest'
import { recipientGiftEmail, whatsappNotArrivedEmail } from './giftcard'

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

const treatmentGift = (over: Parameters<typeof gift>[0] = {}) =>
  gift({
    itemName: 'Certificado de Regalo',
    amountLabel: '$230.05',
    treatments: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'],
    ...over,
  })

describe('gift email for a treatment gift certificate', () => {
  it('shows the treatments and the note, and no dollar figure', () => {
    const { subject, html } = treatmentGift()
    expect(subject).toBe('Juan David Vansice te envió un regalo de Mimosa Spa: Certificado de regalo 🎁')
    expect(html).toContain('2× Masaje Relajante · Facial Hidratante')
    expect(html).toContain(
      'Este certificado equivale al valor de estos tratamientos el día de la compra. Si un precio cambia o la promoción termina, la diferencia se paga en el spa.'
    )
    expect(subject + html).not.toMatch(/\$\s?\d/)
    expect(html).not.toContain('230')
  })
  it('uses the generic subject for the new name and for the name stored before the rename, in both languages', () => {
    for (const itemName of ['Certificado de Regalo', 'Gift Certificate', 'Gift Card de tratamientos', 'Treatments gift card']) {
      expect(treatmentGift({ itemName }).subject).toContain(': Certificado de regalo 🎁')
      expect(treatmentGift({ itemName, locale: 'en' }).subject).toContain(': Gift certificate 🎁')
    }
  })
  it('names a promotion card after its promotion, in the subject too', () => {
    expect(treatmentGift({ itemName: 'Promo Navidad', treatments: ['Masaje Relajante', 'Masaje Relajante'] }).subject).toBe(
      'Juan David Vansice te envió un regalo de Mimosa Spa: Promo Navidad 🎁'
    )
  })
  it('writes the subject and the note in English for an English order', () => {
    const { subject, html } = treatmentGift({ locale: 'en' })
    expect(subject).toBe('Juan David Vansice sent you a Mimosa Spa gift: Gift certificate 🎁')
    expect(html).toContain('This certificate is worth the value of these treatments on the day it was bought.')
  })
  it('still numbers treatment cards when several reach one person', () => {
    expect(treatmentGift({ position: { index: 1, total: 2 } }).subject).toContain('Certificado de regalo (1 de 2) 🎁')
  })
  it('escapes a treatment name', () => {
    expect(treatmentGift({ treatments: ['Masaje <b>Relax</b>'] }).html).toContain('Masaje &lt;b&gt;Relax&lt;/b&gt;')
  })
  it('shows no amount anywhere when the card is a treatment card, even if its treatments are missing', () => {
    for (const treatments of [[], null]) {
      const { subject, html } = treatmentGift({ hideAmount: true, treatments })
      expect(subject + html).not.toMatch(/\$\s?\d/)
      expect(subject + html).not.toContain('230')
    }
  })
  it('changes nothing for a card without treatments', () => {
    expect(gift({ treatments: null })).toEqual(gift())
    expect(gift({ hideAmount: false })).toEqual(gift())
    expect(gift().html).toContain('$100')
  })
})

// To the buyer, when the WhatsApp that carried their gift did not arrive: the
// card is ready all the same, and they can send it themselves.
describe('email to the buyer when the WhatsApp did not arrive', () => {
  const notice = (over: Partial<Parameters<typeof whatsappNotArrivedEmail>[0]> = {}) =>
    whatsappNotArrivedEmail({
      locale: 'es',
      buyerName: 'Ana Pérez',
      recipientName: 'Luis',
      recipientPhone: '50766123456',
      giftUrl: 'https://mimosa.example/gift/tok-card1',
      forwardUrl: 'https://wa.me/?text=Un%20regalo',
      ...over,
    })

  it('says in Spanish what happened, to whom and to which number', () => {
    const mail = notice()
    expect(mail.subject).toBe('No pudimos entregar tu Gift Card por WhatsApp')
    expect(mail.html).toContain('Hola Ana Pérez,')
    expect(mail.html).toContain('Intentamos enviar por WhatsApp la Gift Card para Luis al +50766123456, y el mensaje no llegó.')
  })

  it('says it in English for a purchase made in English', () => {
    const mail = notice({ locale: 'en' })
    expect(mail.subject).toBe("We couldn't deliver your Gift Card by WhatsApp")
    expect(mail.html).toContain('Hi Ana Pérez,')
    expect(mail.html).toContain('We tried to send the Gift Card for Luis by WhatsApp to +50766123456, and the message did not arrive.')
    expect(mail.html).toContain('Send by WhatsApp')
    expect(mail.html).toContain('View the Gift Card')
  })

  it('carries the card and the button to send it by WhatsApp', () => {
    const mail = notice()
    expect(mail.html).toContain('href="https://wa.me/?text=Un%20regalo"')
    expect(mail.html).toContain('Enviar por WhatsApp')
    expect(mail.html).toContain('href="https://mimosa.example/gift/tok-card1"')
    expect(mail.html).toContain('Ver la Gift Card')
  })

  it('names no amount', () => {
    expect(notice().html).not.toMatch(/\$\s?\d/)
  })

  it('greets with no name when the buyer left none, and leaves the number out when there is none', () => {
    const mail = notice({ buyerName: ' ', recipientPhone: null })
    expect(mail.html).toContain('Hola,')
    expect(mail.html).toContain('Intentamos enviar por WhatsApp la Gift Card para Luis, y el mensaje no llegó.')
  })

  // A card with no recipient name is not sent by WhatsApp; its notice names no one.
  it('names no recipient when the card has none', () => {
    expect(notice({ recipientName: '  ' }).html).toContain('Intentamos enviar por WhatsApp la Gift Card al +50766123456, y el mensaje no llegó.')
    expect(notice({ recipientName: '', locale: 'en' }).html).toContain('We tried to send the Gift Card by WhatsApp to +50766123456, and the message did not arrive.')
  })

  it('writes a name as text, never as markup', () => {
    const mail = notice({ buyerName: '<b>Ana</b>', recipientName: 'Luis <script>' })
    expect(mail.html).toContain('&lt;b&gt;Ana&lt;/b&gt;')
    expect(mail.html).toContain('Luis &lt;script&gt;')
    expect(mail.html).not.toContain('<script>')
  })
})

describe('gift email wording for a certificate', () => {
  const cert = (over: Partial<Parameters<typeof recipientGiftEmail>[0]> = {}) => gift({ certificate: true, ...over })

  it('says certificate on the button and in the closing line, in Spanish', () => {
    const { html } = cert()
    expect(html).toContain('Ver mi certificado de regalo')
    expect(html).toContain('Abre tu certificado de regalo, reserva en línea o por WhatsApp +507 6404-9464, y presenta el código de tu certificado de regalo al pagar en el spa.')
    expect(html).not.toContain('gift card')
  })
  it('says certificate on the button and in the closing line, in English', () => {
    const { html } = cert({ locale: 'en' })
    expect(html).toContain('View my gift certificate')
    expect(html).toContain("Open your certificate to book online or via WhatsApp +507 6404-9464, and show your gift certificate's code when paying at the spa.")
    expect(html).not.toContain('gift card')
  })
  it('says certificates in the several-cards lines only when every card is one', () => {
    const all = { index: 1, total: 2, allCertificates: true as const }
    expect(cert({ position: all }).html).toContain('Recibiste 2 certificados de regalo. Este es el 1 de 2;')
    expect(cert({ locale: 'en', position: all }).html).toContain('You received 2 gift certificates. This is 1 of 2;')
    expect(cert({ position: { ...all, mixed: true }, recipientName: 'TT' }).html).toContain('A este correo llegaron 2 certificados de regalo. Este es el 1 de 2, para TT;')
    expect(cert({ locale: 'en', position: { ...all, mixed: true }, recipientName: 'TT' }).html).toContain('This address received 2 gift certificates. This is 1 of 2, for TT;')
    // Unknown or mixed kinds keep "gift cards".
    expect(cert({ position: { index: 1, total: 2 } }).html).toContain('Recibiste 2 gift cards.')
  })
  it('leaves the email of a card by amount exactly as it was', () => {
    expect(gift({ certificate: false })).toEqual(gift())
  })
})
