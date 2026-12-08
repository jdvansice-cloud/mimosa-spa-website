import { describe, it, expect } from 'vitest'
import { bagGiftCardsToCheckout } from './checkoutPayload'
import type { BagGiftCard } from './store'

const base = { key: 'k', catalogItemId: 'c1', name: 'GC', amountCents: 5000, recipientName: 'Ana', designSlug: 'navidad', message: 'Hola' }

describe('bagGiftCardsToCheckout', () => {
  it('email card', () => {
    const g: BagGiftCard = { ...base, deliveryMethod: 'email', recipientEmail: 'a@x.co', deliveryDate: '2026-12-01' }
    expect(bagGiftCardsToCheckout([g])).toEqual([{ catalogItemId: 'c1', recipientName: 'Ana', recipientEmail: 'a@x.co', deliveryMethod: 'email', designSlug: 'navidad', message: 'Hola', deliveryDate: '2026-12-01' }])
  })
  it('whatsapp card', () => {
    const g: BagGiftCard = { ...base, deliveryMethod: 'whatsapp', recipientPhone: '50760000000' }
    expect(bagGiftCardsToCheckout([g])).toEqual([{ catalogItemId: 'c1', recipientName: 'Ana', recipientPhone: '50760000000', deliveryMethod: 'whatsapp', designSlug: 'navidad', message: 'Hola' }])
  })
  it('self card has no email/phone keys', () => {
    const g: BagGiftCard = { ...base, deliveryMethod: 'self', recipientEmail: 'stale@x.co', recipientPhone: '5071' }
    const [o] = bagGiftCardsToCheckout([g])
    expect(o).not.toHaveProperty('recipientEmail')
    expect(o).not.toHaveProperty('recipientPhone')
    expect(o).toMatchObject({ deliveryMethod: 'self', catalogItemId: 'c1' })
  })
  it('sends the sender name when there is one, and omits a blank one', () => {
    const g: BagGiftCard = { ...base, deliveryMethod: 'email', recipientEmail: 'a@b.co', fromName: 'Ana y Luis' }
    expect(bagGiftCardsToCheckout([g])[0]).toMatchObject({ fromName: 'Ana y Luis' })
    expect(bagGiftCardsToCheckout([{ ...g, fromName: '' }])[0]).not.toHaveProperty('fromName')
    expect(bagGiftCardsToCheckout([{ ...g, fromName: undefined }])[0]).not.toHaveProperty('fromName')
  })
  it('sends a treatment card as its selection and the total the bag showed', () => {
    const [out] = bagGiftCardsToCheckout([{ key: 'k', name: 'Gift Card de tratamientos', amountCents: 23005, itbmsCents: 1505,
      selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] },
      treatmentNames: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'],
      recipientName: 'Ana', recipientEmail: 'ana@example.com', deliveryMethod: 'email' }])
    expect(out).toEqual({ selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
      deliveryMethod: 'email', recipientName: 'Ana', recipientEmail: 'ana@example.com' })
  })
  it('a treatment card sent by WhatsApp carries its phone', () => {
    const [out] = bagGiftCardsToCheckout([{ key: 'k', name: 'Gift Card de tratamientos', amountCents: 23005,
      selection: { treatments: [{ id: 101, qty: 2 }] }, recipientName: 'Ana', recipientPhone: '50766123456', deliveryMethod: 'whatsapp' }])
    expect(out).toEqual({ selection: { treatments: [{ id: 101, qty: 2 }] }, expectedTotalCents: 23005,
      deliveryMethod: 'whatsapp', recipientName: 'Ana', recipientPhone: '50766123456' })
  })
  it('pick-up card sends its spa and no contact', () => {
    const g: BagGiftCard = { ...base, deliveryMethod: 'pickup', gcPickupConfigId: 'cfg-cde', recipientEmail: 'stale@x.co', recipientPhone: '5071', deliveryDate: '2026-12-20' }
    expect(bagGiftCardsToCheckout([g])).toEqual([{ catalogItemId: 'c1', deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde', recipientName: 'Ana', designSlug: 'navidad', message: 'Hola' }])
  })
  it('a card with another method never sends a spa left over from an earlier choice', () => {
    const g: BagGiftCard = { ...base, deliveryMethod: 'email', recipientEmail: 'a@x.co', gcPickupConfigId: 'cfg-cde' }
    expect(bagGiftCardsToCheckout([g])[0]).not.toHaveProperty('pickupConfigId')
  })
})
