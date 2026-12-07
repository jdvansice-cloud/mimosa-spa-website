import { describe, it, expect } from 'vitest'
import { GIFT_WHATSAPP_TEMPLATE, giftWhatsappParameters, whatsappName, whatsappSendFailure } from './whatsappMessage'

// What the WhatsApp message of a gift card carries. The text itself lives in
// WATI (docs/WATI_PLANTILLAS.md); the site sends only these three values.

describe('whatsappName', () => {
  it('writes a name on one line with single spaces', () => {
    expect(whatsappName('  Ana\n María\t\t Luisa  ')).toBe('Ana María Luisa')
    expect(whatsappName('Ana  María')).toBe('Ana María')
  })
  it('reads anything that is not text as no name', () => {
    expect(whatsappName(null)).toBe('')
    expect(whatsappName(undefined)).toBe('')
    expect(whatsappName(42)).toBe('')
  })
  it('cuts at 60 characters without leaving half a character', () => {
    expect(whatsappName('a'.repeat(59) + '🎁🎁')).toBe('a'.repeat(59) + '🎁')
    expect(Array.from(whatsappName('ñ'.repeat(80)))).toHaveLength(60)
    expect(whatsappName('a'.repeat(59) + ' bc')).toBe('a'.repeat(59))
  })
  it('does not leave a web address as a link', () => {
    expect(whatsappName('https://premio.example.com/ya')).toBe('https premio. example. com/ya')
    expect(whatsappName('www.premio.com')).toBe('www. premio. com')
  })
  it('does not leave a disguised web address as a link either', () => {
    expect(whatsappName('regalo\u0301.com')).toBe('regaló. com') // the accent typed as a separate mark
    expect(whatsappName('premi\u24de.com')).toBe('premio. com') // a circled letter browsers read as "o"
    expect(whatsappName('premio\u200b.com')).toBe('premio. com') // a zero-width space before the dot
    expect(whatsappName('premio\uff0ecom')).toBe('premio. com') // a full-width dot
    expect(whatsappName('premio\u3002com')).toBe('premio. com') // an ideographic full stop
  })
  it('drops the marks WhatsApp reads as bold, italic, strike and code', () => {
    expect(whatsappName('*Mimosa Spa* _oficial_')).toBe('Mimosa Spa oficial')
    expect(whatsappName('~Ana~ `María`')).toBe('Ana María')
  })
  it('drops a phone number written inside a name', () => {
    expect(whatsappName('Llama al +507 6123-4567')).toBe('Llama al')
    expect(whatsappName('Ana 6612 3456 Pérez')).toBe('Ana Pérez')
  })
  it('leaves ordinary names as they were written', () => {
    for (const name of ['María J. Pérez', 'Luis Pérez Jr.', 'Ana-María O’Brien D\'Angelo', 'Ana 2.0', 'Luis 3ro', 'José Ñandú Güell']) {
      expect(whatsappName(name)).toBe(name)
    }
    expect(whatsappName('J.R. Ramírez')).toBe('J. R. Ramírez')
  })
  it('reads a name made only of invisible characters as no name', () => {
    expect(whatsappName('\u200b\u200d\u2060')).toBe('')
  })
})

describe('giftWhatsappParameters', () => {
  it('goes out under the template Meta approved (read back from WATI on 7 Dec 2026)', () => {
    expect(GIFT_WHATSAPP_TEMPLATE).toBe('giftcard_entrega_b')
  })
  it('carries the recipient, the sender and the card, and no amount', () => {
    expect(giftWhatsappParameters({ recipientName: ' Ana ', buyerName: 'María\nJosé', viewToken: 'tok123' })).toEqual([
      { name: 'nombre', value: 'Ana' },
      { name: 'remitente', value: 'María José' },
      { name: 'tarjeta', value: 'tok123' },
    ])
  })
  it('names no one when the buyer left no name', () => {
    expect(giftWhatsappParameters({ recipientName: 'Ana', buyerName: '  ', viewToken: 't' })?.[1]).toEqual({ name: 'remitente', value: 'Alguien especial' })
    expect(giftWhatsappParameters({ recipientName: 'Ana', buyerName: null, viewToken: 't' })?.[1]).toEqual({ name: 'remitente', value: 'Alguien especial' })
  })
  it('has nothing to send without a recipient name', () => {
    expect(giftWhatsappParameters({ recipientName: ' \n ', buyerName: 'María', viewToken: 't' })).toBeNull()
    expect(giftWhatsappParameters({ recipientName: null, buyerName: 'María', viewToken: 't' })).toBeNull()
  })
})

// What WATI answers to a send. Seen with two real messages on 7 Dec 2026: a
// number with WhatsApp gets `result: true, validWhatsAppNumber: true`; a
// landline gets `result: true` too, with `validWhatsAppNumber: false`, and the
// message then fails. A refusal carries its reason in `info` or `message`.
describe('whatsappSendFailure', () => {
  it('is nothing when WATI took the message for a number on WhatsApp', () => {
    expect(whatsappSendFailure({ result: true, validWhatsAppNumber: true })).toBeNull()
    expect(whatsappSendFailure({ result: true })).toBeNull()
  })
  it('counts a message WATI took for a number that is not on WhatsApp as not sent', () => {
    expect(whatsappSendFailure({ result: true, validWhatsAppNumber: false })).toBe('not on WhatsApp')
  })
  it('keeps the reason of a refusal, wherever WATI wrote it', () => {
    expect(whatsappSendFailure({ result: false, info: 'Template not found' })).toBe('Template not found')
    expect(whatsappSendFailure({ result: false, message: 'Invalid token' })).toBe('Invalid token')
    expect(whatsappSendFailure({ result: false, error: 'HTTP 500: down' })).toBe('HTTP 500: down')
    expect(whatsappSendFailure({ result: false })).toBe('send failed')
    expect(whatsappSendFailure({ result: false, info: 'x'.repeat(400) })).toHaveLength(300)
  })
  it('reads an answer with no result as a refusal', () => {
    expect(whatsappSendFailure({} as never)).toBe('send failed')
    expect(whatsappSendFailure(null as never)).toBe('send failed')
  })
})
