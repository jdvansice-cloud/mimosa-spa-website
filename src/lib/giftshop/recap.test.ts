import { describe, it, expect } from 'vitest'
import { bagDeliveryLine, recapLine } from './recap'

const base = { recipientName: 'María', deliveryMethod: 'email' as const, recipientEmail: 'maria@example.com', recipientPhone: '', scheduledDate: '' }

describe('recapLine', () => {
  it('email, sent on payment', () => {
    expect(recapLine(base, 'es')).toBe('Para María · por correo a maria@example.com · se envía al pagar')
    expect(recapLine(base, 'en')).toBe('For María · by email to maria@example.com · sent when you pay')
  })
  it('email, scheduled', () => {
    expect(recapLine({ ...base, scheduledDate: '2026-09-20' }, 'es')).toBe('Para María · por correo a maria@example.com · se envía el 20 de septiembre')
    expect(recapLine({ ...base, scheduledDate: '2026-09-20' }, 'en')).toBe('For María · by email to maria@example.com · sent on September 20')
  })
  it('whatsapp', () => {
    expect(recapLine({ ...base, deliveryMethod: 'whatsapp', recipientEmail: '', recipientPhone: '50761234567' }, 'es')).toBe('Para María · por WhatsApp al +50761234567 · se envía al pagar')
  })
  it('self', () => {
    expect(recapLine({ ...base, deliveryMethod: 'self', recipientEmail: '' }, 'es')).toBe('Para María · te la entregamos a ti en el comprobante')
    expect(recapLine({ ...base, deliveryMethod: 'self', recipientEmail: '' }, 'en')).toBe('For María · we hand it to you in your receipt')
  })
})

describe('recapLine for a card picked up at a spa', () => {
  const pickup = { ...base, deliveryMethod: 'pickup' as const, recipientEmail: '', pickupSpaName: 'San Francisco' }
  it('names the spa and says the buyer is told by email', () => {
    expect(recapLine(pickup, 'es')).toBe('Para María · Para recoger en San Francisco: te avisaremos por correo cuando esté lista.')
    expect(recapLine(pickup, 'en')).toBe('For María · To pick up at San Francisco: we will let you know by email when it is ready.')
  })
  it('never names a send day', () => {
    expect(recapLine({ ...pickup, scheduledDate: '2026-12-24' }, 'es')).not.toContain('diciembre')
  })
})

describe('bagDeliveryLine', () => {
  it('describes each delivery as the bag lists it', () => {
    expect(bagDeliveryLine({ deliveryMethod: 'email', recipientEmail: 'a@b.co' }, 'es')).toBe('por correo a a@b.co')
    expect(bagDeliveryLine({ deliveryMethod: 'whatsapp', recipientPhone: '507 6123-4567' }, 'en')).toBe('by WhatsApp to +50761234567')
    expect(bagDeliveryLine({ deliveryMethod: 'self' }, 'es')).toBe('te la entregamos a ti')
    expect(bagDeliveryLine({ deliveryMethod: 'self' }, 'en')).toBe('delivered to you')
  })
  it('a pick-up card names its spa', () => {
    expect(bagDeliveryLine({ deliveryMethod: 'pickup', gcPickupConfigId: 'cfg-sf', gcPickupName: 'San Francisco' }, 'es'))
      .toBe('Para recoger en San Francisco: te avisaremos por correo cuando esté lista.')
    expect(bagDeliveryLine({ deliveryMethod: 'pickup', gcPickupConfigId: 'cfg-sf' }, 'en'))
      .toBe('To pick up at the spa: we will let you know by email when it is ready.')
  })
})
