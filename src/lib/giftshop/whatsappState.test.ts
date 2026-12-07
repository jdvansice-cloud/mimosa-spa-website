import { describe, it, expect } from 'vitest'
import { EMAIL_ONLY_RESEND, resendQuestion, whatsappState } from './whatsappState'

// What the admin list of online gift cards says about a card's WhatsApp.
const SENT = '2026-12-07T18:03:02.000Z'
const order = (over: Parameters<typeof whatsappState>[0] = {}) => ({
  delivery_whatsapp: true,
  whatsapp_sent_at: null,
  whatsapp_delivered_at: null,
  whatsapp_error: null,
  whatsapp_failure_notified_at: null,
  ...over,
})

describe('whatsappState', () => {
  it('says nothing for a card that did not ask for WhatsApp', () => {
    expect(whatsappState(order({ delivery_whatsapp: false }))).toBeNull()
    expect(whatsappState({})).toBeNull()
  })

  it('shows a card that is waiting for its message', () => {
    expect(whatsappState(order())).toEqual({ mark: '💬—', title: 'WhatsApp pendiente de enviar', failed: false })
  })

  it('shows a message WATI took', () => {
    expect(whatsappState(order({ whatsapp_sent_at: SENT }))).toEqual({ mark: '💬✓', title: 'WhatsApp enviado', failed: false })
  })

  it('shows a message that reached the phone', () => {
    expect(whatsappState(order({ whatsapp_sent_at: SENT, whatsapp_delivered_at: SENT }))).toEqual({
      mark: '💬✓✓', title: 'WhatsApp entregado', failed: false,
    })
  })

  // Rows read before the delivery migration carry no "delivered" column at all.
  it('reads a row that has no "delivered" column as sent', () => {
    expect(whatsappState({ delivery_whatsapp: true, whatsapp_sent_at: SENT })).toMatchObject({ mark: '💬✓' })
  })

  it('shows a failure with its reason in Spanish', () => {
    const reason = (whatsapp_error: string) => whatsappState(order({ whatsapp_error }))
    expect(reason('not on WhatsApp')).toEqual({ mark: '💬✗', title: 'WhatsApp no entregado: el número no tiene WhatsApp', failed: true })
    expect(reason('placeholder phone')?.title).toBe('WhatsApp no entregado: el número no es válido')
    expect(reason('no recipient name')?.title).toBe('WhatsApp no entregado: falta el nombre de quien recibe')
    expect(reason('Message undeliverable')?.title).toBe('WhatsApp no entregado: WhatsApp no pudo entregarlo')
    expect(reason('not delivered')?.title).toBe('WhatsApp no entregado: WhatsApp no pudo entregarlo')
  })

  it('says in Spanish that WATI did not answer', () => {
    expect(whatsappState(order({ whatsapp_error: 'WATI did not answer' }))?.title).toBe('WhatsApp no entregado: WATI no respondió')
  })

  it('shows any other reason as WATI wrote it', () => {
    expect(whatsappState(order({ whatsapp_error: 'Template not found' }))?.title).toBe('WhatsApp no entregado: Template not found')
  })

  it('says when the buyer was told', () => {
    expect(
      whatsappState(order({ whatsapp_error: 'not on WhatsApp', whatsapp_failure_notified_at: SENT }))?.title
    ).toBe('WhatsApp no entregado: el número no tiene WhatsApp · se avisó al comprador')
  })

  // A failure wins: after one, the order is back to "not sent".
  it('shows the failure of an order that carries both a reason and an old "sent"', () => {
    expect(whatsappState(order({ whatsapp_sent_at: SENT, whatsapp_error: 'not on WhatsApp' }))).toMatchObject({ mark: '💬✗', failed: true })
  })

  it('shows a message that was sent for an order that no longer asks for WhatsApp', () => {
    expect(whatsappState(order({ delivery_whatsapp: false, whatsapp_sent_at: SENT }))).toMatchObject({ mark: '💬✓' })
  })
})

// "Reenviar" on the list sends everything again, the WhatsApp included. Before
// it messages someone who already has the gift, the list asks.
describe('what the list asks before "Reenviar" messages a recipient again', () => {
  it('asks nothing when no WhatsApp went', () => {
    expect(resendQuestion(order())).toBeNull()
    expect(resendQuestion(order({ whatsapp_error: 'not on WhatsApp' }))).toBeNull()
    expect(resendQuestion(order({ delivery_whatsapp: false }))).toBeNull()
    expect(resendQuestion({})).toBeNull()
  })

  it('asks before a WhatsApp that was sent goes again', () => {
    const question = resendQuestion(order({ whatsapp_sent_at: SENT }))
    expect(question).toContain('ya se envió')
    expect(question).toContain('otra vez')
  })

  it('says so when the WhatsApp was delivered', () => {
    expect(resendQuestion(order({ whatsapp_sent_at: SENT, whatsapp_delivered_at: SENT }))).toContain('ya se entregó')
  })

  // "Reenviar" sends a WhatsApp only on an order that asks for one.
  it('asks nothing on an order that no longer asks for WhatsApp', () => {
    expect(resendQuestion(order({ delivery_whatsapp: false, whatsapp_sent_at: SENT }))).toBeNull()
  })
})

describe('what the card page\'s "Reenviar correo" asks for', () => {
  it('is the email alone', () => {
    expect(EMAIL_ONLY_RESEND).toEqual({ action: 'resend', channel: 'email' })
  })
})
