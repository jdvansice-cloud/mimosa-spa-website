import { describe, it, expect } from 'vitest'
import { GIFT_WHATSAPP_TEMPLATE, giftWhatsappParameters, whatsappName } from './whatsappMessage'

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
  it('leaves an initial and its full stop alone', () => {
    expect(whatsappName('María J. Pérez')).toBe('María J. Pérez')
  })
})

describe('giftWhatsappParameters', () => {
  it('goes out under the template submitted to Meta', () => {
    expect(GIFT_WHATSAPP_TEMPLATE).toBe('giftcard_entrega')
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
