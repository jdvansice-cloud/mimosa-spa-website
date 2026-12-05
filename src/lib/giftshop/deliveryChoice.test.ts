import { describe, it, expect } from 'vitest'
import { chooseDelivery, deliveryOptions, pickupBagFields, pickupBranchError } from './deliveryChoice'

// The delivery picker of the gift card shop, as pure rules: which choices are
// offered, what a choice clears, and what a pick-up card carries into the bag.

const form = {
  deliveryMethod: 'email' as const,
  recipientName: 'Luis',
  recipientEmail: 'luis@example.com',
  recipientPhone: '50761234567',
  scheduledDate: '2026-12-24',
  pickupConfigId: '',
  message: 'Para ti',
}
const branches = [
  { id: 'cfg-cde', name: 'Costa del Este' },
  { id: 'cfg-sf', name: 'San Francisco' },
]

describe('deliveryOptions', () => {
  it('offers pick-up only when some spa offers it', () => {
    expect(deliveryOptions({ whatsappAvailable: false, treatmentCard: false, pickupOffered: false })).toEqual(['email', 'self'])
    expect(deliveryOptions({ whatsappAvailable: false, treatmentCard: false, pickupOffered: true })).toEqual(['email', 'self', 'pickup'])
  })
  it('offers WhatsApp only when it is on and the card is not a treatment card', () => {
    expect(deliveryOptions({ whatsappAvailable: true, treatmentCard: false, pickupOffered: true })).toEqual(['email', 'whatsapp', 'self', 'pickup'])
    expect(deliveryOptions({ whatsappAvailable: true, treatmentCard: true, pickupOffered: true })).toEqual(['email', 'self', 'pickup'])
  })
})

describe('chooseDelivery', () => {
  it('choosing pick-up clears the send day and the recipient contacts, and keeps name and message', () => {
    expect(chooseDelivery(form, 'pickup')).toEqual({
      ...form, deliveryMethod: 'pickup', recipientEmail: '', recipientPhone: '', scheduledDate: '',
    })
  })
  it('choosing another method clears the spa and keeps what was typed', () => {
    const picked = { ...form, deliveryMethod: 'pickup' as const, pickupConfigId: 'cfg-sf' }
    expect(chooseDelivery(picked, 'email')).toEqual({ ...picked, deliveryMethod: 'email', pickupConfigId: '' })
    expect(chooseDelivery(picked, 'self')).toMatchObject({ deliveryMethod: 'self', pickupConfigId: '' })
  })
})

describe('pickupBranchError', () => {
  it('asks for a spa from the list on a pick-up card', () => {
    expect(pickupBranchError({ deliveryMethod: 'pickup', pickupConfigId: '' }, branches)).toBe(true)
    expect(pickupBranchError({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-old' }, branches)).toBe(true)
    expect(pickupBranchError({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-sf' }, branches)).toBe(false)
  })
  it('asks nothing of any other card', () => {
    expect(pickupBranchError({ deliveryMethod: 'email', pickupConfigId: '' }, branches)).toBe(false)
  })
})

describe('pickupBagFields', () => {
  it('a pick-up card carries its spa and the spa name for the bag', () => {
    expect(pickupBagFields({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-sf' }, branches)).toEqual({
      gcPickupConfigId: 'cfg-sf', gcPickupName: 'San Francisco',
    })
  })
  it('any other card carries none', () => {
    expect(pickupBagFields({ deliveryMethod: 'email', pickupConfigId: 'cfg-sf' }, branches)).toEqual({})
  })
})
