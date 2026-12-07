import { describe, it, expect } from 'vitest'
import { lineDelivery, resolveDelivery, WHATSAPP_NUMBER_INVALID } from './delivery'

describe('resolveDelivery', () => {
  it('email: requires a valid address and sends by email only', () => {
    const r = resolveDelivery({ deliveryMethod: 'email', recipientEmail: ' Maria@Example.com ', recipientPhone: '50761234567' })
    expect(r).toEqual({
      ok: true, method: 'email', recipientEmail: 'maria@example.com', recipientPhone: null,
      deliveryEmail: true, deliveryWhatsapp: false, allowSchedule: true, pickupConfigId: null,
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
      deliveryEmail: false, deliveryWhatsapp: true, allowSchedule: true, pickupConfigId: null,
    })
  })

  it('whatsapp: asks for the number when there is none', () => {
    expect(resolveDelivery({ deliveryMethod: 'whatsapp', recipientPhone: '' })).toEqual({ ok: false, error: 'Indica el WhatsApp de quien recibe' })
    expect(resolveDelivery({ deliveryMethod: 'whatsapp' })).toEqual({ ok: false, error: 'Indica el WhatsApp de quien recibe' })
  })
  // The sender (lib/booking/wati.ts) refuses these numbers. Checkout must
  // refuse them first: the buyer would pay and the message would never leave.
  it('whatsapp: refuses, before anything is charged, a number the sender would not send to', () => {
    for (const recipientPhone of ['1234', '507 6123-456', '+507 6000-0000', '6000 0000', '507 6111-1111']) {
      expect(resolveDelivery({ deliveryMethod: 'whatsapp', recipientPhone })).toEqual({ ok: false, error: WHATSAPP_NUMBER_INVALID })
    }
  })
  it('whatsapp: keeps the number as it is sent: eight digits are Panamanian, another country stays as typed', () => {
    expect(resolveDelivery({ deliveryMethod: 'whatsapp', recipientPhone: '6123-4567' })).toMatchObject({ ok: true, recipientPhone: '50761234567' })
    expect(resolveDelivery({ deliveryMethod: 'whatsapp', recipientPhone: '+1 (305) 555-1234' })).toMatchObject({ ok: true, recipientPhone: '13055551234' })
  })
  it('an old line with no method and only a phone follows the same number rule', () => {
    expect(resolveDelivery({ recipientPhone: '507 6123-456' })).toEqual({ ok: false, error: WHATSAPP_NUMBER_INVALID })
    expect(resolveDelivery({ recipientPhone: '6123-4567' })).toMatchObject({ ok: true, method: 'whatsapp', recipientPhone: '50761234567' })
    // With an email the card goes by email; the phone is kept as it was, as before.
    expect(resolveDelivery({ recipientEmail: 'a@x.co', recipientPhone: '1234' })).toMatchObject({ ok: true, method: 'email', recipientPhone: '1234' })
  })

  it('self: stores no recipient contact and sends nothing', () => {
    const r = resolveDelivery({ deliveryMethod: 'self', recipientEmail: 'x@y.com', recipientPhone: '50761234567' })
    expect(r).toEqual({
      ok: true, method: 'self', recipientEmail: null, recipientPhone: null,
      deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false, pickupConfigId: null,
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
      deliveryEmail: true, deliveryWhatsapp: true, allowSchedule: true, pickupConfigId: null,
    })
    const none = resolveDelivery({})
    expect(none).toEqual({
      ok: true, method: 'self', recipientEmail: null, recipientPhone: null,
      deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false, pickupConfigId: null,
    })
  })

  describe('pickup', () => {
    const WRONG = { ok: false, error: 'Elige el spa donde se recoge la tarjeta' }
    const opts = { pickupBranches: ['cfg-cde', 'cfg-sfc'] }

    it('a spa from the list is accepted, with no recipient contact and no schedule', () => {
      expect(resolveDelivery({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-sfc', recipientEmail: 'a@b.co', recipientPhone: '50760000000' }, opts)).toEqual({
        ok: true, method: 'pickup', recipientEmail: null, recipientPhone: null,
        deliveryEmail: false, deliveryWhatsapp: false, allowSchedule: false, pickupConfigId: 'cfg-sfc',
      })
    })

    it('a spa not in the list, or no spa, is refused', () => {
      expect(resolveDelivery({ deliveryMethod: 'pickup', pickupConfigId: 'other' }, opts)).toEqual(WRONG)
      expect(resolveDelivery({ deliveryMethod: 'pickup' }, opts)).toEqual(WRONG)
      expect(resolveDelivery({ deliveryMethod: 'pickup', pickupConfigId: 42 }, opts)).toEqual(WRONG)
    })

    // Pick-up switched off, or a list that could not be read: no spa to choose from.
    it('with no list, pick-up is refused as not available right now', () => {
      const OFF = { ok: false, error: 'La recogida en el spa no está disponible en este momento.' }
      expect(resolveDelivery({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde' }, { pickupBranches: [] })).toEqual(OFF)
      expect(resolveDelivery({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde' })).toEqual(OFF)
      expect(resolveDelivery({ deliveryMethod: 'pickup' })).toEqual(OFF)
    })

    it('other methods carry no pick-up spa', () => {
      for (const deliveryMethod of ['email', 'whatsapp', 'self'] as const) {
        const r = resolveDelivery({ deliveryMethod, recipientEmail: 'a@b.co', recipientPhone: '50766123456', pickupConfigId: 'cfg-cde' }, opts)
        expect(r.ok && r.pickupConfigId).toBe(null)
      }
      const legacy = resolveDelivery({ recipientEmail: 'a@b.co' }, opts)
      expect(legacy.ok && legacy.pickupConfigId).toBe(null)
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

  it('a pick-up card is neither emailed nor sent on WhatsApp and never has a send day', () => {
    expect(lineDelivery({ ...paidLine, gc_delivery_method: 'pickup', gc_delivery_date: '2026-12-24', gc_recipient_email: 'a@b.co' }))
      .toEqual({ delivery_email: false, delivery_whatsapp: false, scheduled_send_at: null })
  })

  it('a chosen day is sent at 9 in the morning in Panama', () => {
    expect(lineDelivery({ ...paidLine, gc_delivery_method: 'email', gc_delivery_date: '2026-12-24' }).scheduled_send_at)
      .toBe('2026-12-24T14:00:00.000Z')
  })
})
