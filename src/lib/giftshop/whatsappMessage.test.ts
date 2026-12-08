import { describe, it, expect } from 'vitest'
import {
  GIFT_WHATSAPP_TEMPLATE,
  giftWhatsappParameters,
  whatsappDeliveryOutcome,
  whatsappName,
  whatsappSendFailure,
} from './whatsappMessage'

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

// What WATI answers to a send. A refusal carries its reason in `info` or
// `message`. A message it takes comes with `validWhatsAppNumber`, and that is
// not what becomes of the message: on 7 Dec 2026 it was `false` for a landline
// (the message failed), and on 7 and 8 Dec 2026 it was `false` for two mobiles
// WATI had never written to, whose gifts arrived while the site told their
// buyers they had not. What became of a message is asked afterwards
// (whatsappDeliveryOutcome).
describe('whatsappSendFailure', () => {
  it('is nothing when WATI took the message', () => {
    expect(whatsappSendFailure({ result: true, validWhatsAppNumber: true })).toBeNull()
    expect(whatsappSendFailure({ result: true })).toBeNull()
  })
  it('is nothing when WATI took the message and doubts the number: the delivery check says what became of it', () => {
    expect(whatsappSendFailure({ result: true, validWhatsAppNumber: false })).toBeNull()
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

// What became of a message, read from what WATI holds for the number
// (`getMessages`). The two shapes below are the real answers of 7 Dec 2026:
// one message to a phone with WhatsApp, one to a landline. A message carries
// no id the send answered with, so it is found by its template and its time.
describe('whatsappDeliveryOutcome', () => {
  const SENT_AT = '2026-12-07T18:03:02.000Z'
  const message = (over: Record<string, unknown> = {}) => ({
    eventDescription: 'Broadcast message with using "giftcard_entrega_b" template was received 07|12|2026',
    finalText: 'Hola Prueba,\n\nMimosa (prueba) te ha enviado una Gift Card de Mimosa Spa Retreat.',
    statusString: 'DELIVERED',
    id: '6b16f4d88a5c91d94b1546f2',
    created: '2026-12-07T18:03:04.247Z',
    conversationId: '6b16f4d76b7545eb26330e66',
    eventType: 'broadcastMessage',
    ...over,
  })
  const outcome = (items: unknown, sentAt = SENT_AT) =>
    whatsappDeliveryOutcome(items, { template: 'giftcard_entrega_b', sentAt })

  it('reads a message that reached the phone as delivered', () => {
    expect(outcome([message()])).toEqual({ state: 'delivered' })
    expect(outcome([message({ statusString: 'READ' })])).toEqual({ state: 'delivered' })
    expect(outcome([message({ statusString: 'Replied' })])).toEqual({ state: 'delivered' })
  })

  it('reads a message WATI could not deliver as failed, with its reason', () => {
    expect(outcome([message({ statusString: 'FAILED', failedDetail: 'Message undeliverable' })])).toEqual({
      state: 'failed', reason: 'Message undeliverable',
    })
    expect(outcome([message({ statusString: 'FAILED' })])).toEqual({ state: 'failed', reason: 'not delivered' })
    expect(outcome([message({ statusString: 'FAILED', failedDetail: 'x'.repeat(400) })])).toMatchObject({
      reason: 'x'.repeat(300),
    })
  })

  it('keeps waiting for a message that is on its way, or in a state it does not know', () => {
    expect(outcome([message({ statusString: 'SENT' })])).toEqual({ state: 'waiting' })
    expect(outcome([message({ statusString: 'PENDING' })])).toEqual({ state: 'waiting' })
    expect(outcome([message({ statusString: undefined })])).toEqual({ state: 'waiting' })
  })

  // Only an explicit failure is a failure: anything it cannot find or read
  // changes nothing (a buyer is never told a gift that arrived did not).
  it('keeps waiting when the message is not among those WATI answers', () => {
    expect(outcome([])).toEqual({ state: 'waiting' })
    expect(outcome([message({ eventType: 'message', statusString: 'FAILED' })])).toEqual({ state: 'waiting' })
    expect(outcome([message({
      eventDescription: 'Broadcast message with using "recordatorio_cita4" template was received 07|12|2026',
      statusString: 'FAILED',
    })])).toEqual({ state: 'waiting' })
  })

  it('does not take another template whose name only starts the same', () => {
    expect(whatsappDeliveryOutcome([message({ statusString: 'FAILED' })], { template: 'giftcard_entrega', sentAt: SENT_AT })).toEqual({ state: 'waiting' })
  })

  it('does not take a message of another time for this one', () => {
    expect(outcome([message({ statusString: 'FAILED', created: '2026-12-06T18:03:04.000Z' })])).toEqual({ state: 'waiting' })
    expect(outcome([message({ statusString: 'FAILED', created: '2026-12-07T18:19:03.000Z' })])).toEqual({ state: 'waiting' })
    expect(outcome([message({ statusString: 'FAILED', created: '2026-12-07T17:59:00.000Z' })])).toEqual({ state: 'waiting' })
    expect(outcome([message({ statusString: 'FAILED', created: 'yesterday' })])).toEqual({ state: 'waiting' })
  })

  // Two cards to the same phone, sent seconds apart: each order reads the
  // first message that came after its own send.
  it('reads, of two messages to the same phone, the one that followed this send', () => {
    const first = message({ statusString: 'FAILED', failedDetail: 'Message undeliverable', created: '2026-12-07T18:03:04.900Z' })
    const second = message({ statusString: 'DELIVERED', created: '2026-12-07T18:03:05.500Z', id: 'm2' })
    expect(outcome([second, first], '2026-12-07T18:03:02.000Z')).toMatchObject({ state: 'failed' })
    expect(outcome([second, first], '2026-12-07T18:03:05.000Z')).toEqual({ state: 'delivered' })
  })

  it('takes a message stamped a moment before the send when none came after (clocks differ)', () => {
    expect(outcome([message({ created: '2026-12-07T18:03:01.500Z' })])).toEqual({ state: 'delivered' })
  })

  it('keeps waiting on an answer that is not a list of messages', () => {
    for (const answer of [null, undefined, 'error', { items: [] }, [null, 7, 'x', {}]]) {
      expect(outcome(answer)).toEqual({ state: 'waiting' })
    }
    expect(whatsappDeliveryOutcome([message({ statusString: 'FAILED' })], { template: 'giftcard_entrega_b', sentAt: 'not a time' })).toEqual({ state: 'waiting' })
  })
})
