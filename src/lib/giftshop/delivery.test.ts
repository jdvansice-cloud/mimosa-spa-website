import { describe, it, expect } from 'vitest'
import { lineDelivery, resolveDelivery } from './delivery'

describe('resolveDelivery', () => {
  it('email: requires a valid address and sends by email only', () => {
    const r = resolveDelivery({ deliveryMethod: 'email', recipientEmail: ' Maria@Example.com ', recipientPhone: '50761234567' })
    expect(r).toEqual({
      ok: true, method: 'email', recipientEmail: 'maria@example.com', recipientPhone: null,
      deliveryEmail: true, deliveryWhatsapp: false, allowSchedule: true,
    })
  })

  it('email: rejects a missing or malformed address', () => {
    expect(resolveDelivery({ deliveryMethod: 'email', recipientEmail: '' })).toEqual({ ok: false, error: 'Indica el correo de quien recibe' })
    expect(resolveDelivery({ deliveryMethod: 'email', recipientEmail: 'nope' })).toEqual({ ok: false, error: 'Correo del destinatario inválido' })
  })

  it('whatsapp: keeps digits only and sends by WhatsApp only', () => {
    const r = resolveDelivery({ deliveryMethod: 'whatsapp', recipientPhone: '+507 6123-4567', recipientEmail: 'x@y.com' })
    expect(r).toEqual({
      ok: true, method: 'whatsapp', recipientEmail: null, recipientPhone: '50761234567',
      deliveryEmail: false, deliveryWhatsapp: true, allowSchedule: true,
    })
  })

  it('whatsapp: rejects a number shorter than 8 digits', () => {
    expect(resolveDelivery({ deliveryMethod: 'whatsapp', recipientPhone: '1234' })).toEqual({ ok: false, error: 'Indica el WhatsApp de quien recibe' })
  })

  it('self: stores no recipient contact and sends nothing', () => {
    const r = resolveDelivery({ deliveryMethod: 'self', recipientEmail: 'x@y.com', recipientPhone: '50761234567' })
    expect(r).toEqual({
      ok: true, method: 'self', recipientEmail: null, recipientPhone: null,
      deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false,
    })
  })

  it('self never allows a scheduled send', () => {
    const r = resolveDelivery({ deliveryMethod: 'self' })
    expect(r.ok && r.allowSchedule).toBe(false)
  })

  it('rejects an unknown method', () => {
    expect(resolveDelivery({ deliveryMethod: 'pigeon' })).toEqual({ ok: false, error: 'Método de entrega inválido' })
  })

  it('legacy body without deliveryMethod keeps the old derivation (both flags from the fields)', () => {
    const r = resolveDelivery({ recipientEmail: 'a@b.co', recipientPhone: '50761234567' })
    expect(r).toEqual({
      ok: true, method: 'email', recipientEmail: 'a@b.co', recipientPhone: '50761234567',
      deliveryEmail: true, deliveryWhatsapp: true, allowSchedule: true,
    })
    const none = resolveDelivery({})
    expect(none).toEqual({
      ok: true, method: 'self', recipientEmail: null, recipientPhone: null,
      deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false,
    })
  })
})

// A paid line of the bag, read the way its gift card row will be written.
describe('lineDelivery', () => {
  const paidLine = { gc_delivery_method: null, gc_recipient_email: null, gc_delivery_date: null }

  it('email, WhatsApp and self are told apart by the method the buyer chose', () => {
    expect(lineDelivery({ ...paidLine, gc_delivery_method: 'email', gc_recipient_email: 'luis@example.com' }))
      .toEqual({ delivery_email: true, delivery_whatsapp: false, scheduled_send_at: null })
    expect(lineDelivery({ ...paidLine, gc_delivery_method: 'whatsapp' }))
      .toEqual({ delivery_email: false, delivery_whatsapp: true, scheduled_send_at: null })
    expect(lineDelivery({ ...paidLine, gc_delivery_method: 'self' }))
      .toEqual({ delivery_email: false, delivery_whatsapp: false, scheduled_send_at: null })
  })

  it('a line saved before the method was stored goes by email when it has an address, else the buyer delivers it', () => {
    expect(lineDelivery({ ...paidLine, gc_recipient_email: 'luis@example.com' }).delivery_email).toBe(true)
    expect(lineDelivery(paidLine)).toEqual({ delivery_email: false, delivery_whatsapp: false, scheduled_send_at: null })
    expect(lineDelivery({ gc_recipient_email: null, gc_delivery_date: null }).delivery_email).toBe(false)
  })

  it('a chosen day is sent at 9 in the morning in Panama', () => {
    expect(lineDelivery({ ...paidLine, gc_delivery_method: 'email', gc_delivery_date: '2026-12-24' }).scheduled_send_at)
      .toBe('2026-12-24T14:00:00.000Z')
  })
})
