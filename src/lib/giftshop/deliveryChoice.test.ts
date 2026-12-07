import { describe, it, expect } from 'vitest'
import { chooseDelivery, contactBagFields, deliveryOptions, pickupBagFields, pickupBranchError } from './deliveryChoice'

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
    expect(deliveryOptions({ whatsappAvailable: false, pickupOffered: false })).toEqual(['email', 'self'])
    expect(deliveryOptions({ whatsappAvailable: false, pickupOffered: true })).toEqual(['email', 'self', 'pickup'])
  })
  it('offers WhatsApp whenever it is on, for every kind of card', () => {
    expect(deliveryOptions({ whatsappAvailable: true, pickupOffered: true })).toEqual(['email', 'whatsapp', 'self', 'pickup'])
    expect(deliveryOptions({ whatsappAvailable: true, pickupOffered: false })).toEqual(['email', 'whatsapp', 'self'])
  })
  it('has no say on the kind of card: a treatment card is offered the same choices', () => {
    // @ts-expect-error the picker no longer asks what kind of card it is
    expect(deliveryOptions({ whatsappAvailable: true, treatmentCard: true, pickupOffered: true })).toEqual(['email', 'whatsapp', 'self', 'pickup'])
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

// What the shop puts in the bag line of ANY card, a treatment card included
// (its branch of the shop used to leave the phone out).
describe('contactBagFields', () => {
  it('carries each contact only for the method that uses it', () => {
    expect(contactBagFields({ ...form, deliveryMethod: 'email' })).toEqual({ recipientEmail: 'luis@example.com', deliveryDate: '2026-12-24' })
    expect(contactBagFields({ ...form, deliveryMethod: 'whatsapp' })).toEqual({ recipientPhone: '50761234567', deliveryDate: '2026-12-24' })
  })
  it('a card for the buyer or picked up at a spa has no contact and no send day', () => {
    expect(contactBagFields({ ...form, deliveryMethod: 'self' })).toEqual({})
    expect(contactBagFields({ ...form, deliveryMethod: 'pickup' })).toEqual({})
  })
  it('leaves out what was not written', () => {
    expect(contactBagFields({ ...form, deliveryMethod: 'email', recipientEmail: '  ana@example.com ', scheduledDate: '' })).toEqual({ recipientEmail: 'ana@example.com' })
    expect(contactBagFields({ ...form, deliveryMethod: 'whatsapp', recipientPhone: '' })).toEqual({ deliveryDate: '2026-12-24' })
  })
})
