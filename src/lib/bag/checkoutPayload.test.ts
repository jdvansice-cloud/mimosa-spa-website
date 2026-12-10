import { describe, it, expect } from 'vitest'
import { bagGiftCardsToCheckout, checkoutOrderBody } from './checkoutPayload'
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

describe('checkoutOrderBody', () => {
  const session = {
    locationId: 2,
    locationName: 'San Francisco',
    services: [
      { sessionTypeId: 49, name: 'Masaje Relax 60', priceCents: 9000, durationMinutes: 60 },
      { sessionTypeId: 300, name: 'Extra Craneo 15', priceCents: 1500, isAddon: true },
    ],
    staffId: 55,
    staffRequested: true,
    staffName: 'Laura',
    startDateTime: '2026-12-10T17:00:00',
  }
  const card: BagGiftCard = { ...base, deliveryMethod: 'self' }
  const input = {
    locale: 'es',
    clientId: 111,
    buyer: { name: 'Ana Pérez', email: 'ana@example.com', phone: '', marketingOptIn: false },
    giftCards: [card],
    redemptions: ['MO000023'],
    promoCode: 'NAVIDAD',
  }

  it('an order with its appointment: the appointment, the code and the gift card balances', () =>
    expect(checkoutOrderBody({ ...input, session })).toEqual({
      locale: 'es',
      locationId: 2,
      clientId: 111,
      buyerName: 'Ana Pérez',
      buyerEmail: 'ana@example.com',
      buyerPhone: undefined,
      marketingOptIn: false,
      session: {
        services: [
          { sessionTypeId: 49, isAddon: false },
          { sessionTypeId: 300, isAddon: true },
        ],
        staffId: 55,
        staffRequested: true,
        startDateTime: '2026-12-10T17:00:00',
      },
      giftCards: bagGiftCardsToCheckout([card]),
      redemptions: [{ barcode: 'MO000023' }],
      promoCode: 'NAVIDAD',
      website: '',
    }))

  it('a single appointment carries no couples key', () =>
    expect(checkoutOrderBody({ ...input, session }).session).not.toHaveProperty('couples'))

  it('a couples appointment is marked (the paid-order route refuses it), its services the booker’s as before', () => {
    const relax = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
    const body = checkoutOrderBody({
      ...input,
      session: { ...session, services: [relax], staffId: undefined, staffRequested: false, couples: { companionService: relax } },
    })
    expect(body.session).toMatchObject({ couples: true, services: [{ sessionTypeId: 101, isAddon: false }] })
  })

  it('gift cards alone (the appointment just booked at the spa): no code and no gift card balance, whatever the page still holds', () => {
    const body = checkoutOrderBody({ ...input, session: null })
    expect(body.session).toBeNull()
    expect(body.locationId).toBe(1)
    expect(body.redemptions).toEqual([])
    expect(JSON.parse(JSON.stringify(body))).not.toHaveProperty('promoCode')
    expect(body.giftCards).toEqual(bagGiftCardsToCheckout([card]))
  })
})
