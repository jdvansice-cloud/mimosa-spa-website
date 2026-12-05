import { describe, it, expect } from 'vitest'
import { isTreatmentCardLine, thankYouCards, type IssuedCard, type ThankYouLine } from './thankYouCards'

// The buyer reaches the thank-you page as soon as the payment is recorded; the
// cards are issued after that, one by one, a few seconds each.

const line = (over: Partial<ThankYouLine> = {}): ThankYouLine => ({
  name_es: 'Gift Card $100', name_en: 'Gift Card $100',
  gc_recipient_name: 'Luis', gc_recipient_email: 'luis@example.com', gc_recipient_phone: null,
  gc_delivery_method: 'email', gc_delivery_date: null,
  ...over,
})
const issued = (n: number, over: Partial<IssuedCard> = {}): IssuedCard => ({
  id: `g${n}`, order_number: `MO-0004AB-G${n}`, item_name: 'Gift Card $100', gift_card_id: `card${n}`,
  recipient_name: 'Luis', recipient_email: 'luis@example.com', recipient_phone: null,
  delivery_email: true, delivery_whatsapp: false, scheduled_send_at: null, receipt_sent_at: null,
  ...over,
})
const paidAt = '2026-12-02T20:31:00.000Z'
const secondsLater = (s: number) => new Date(Date.parse(paidAt) + s * 1000)
const page = (over: Partial<Parameters<typeof thankYouCards>[0]> = {}) =>
  thankYouCards({
    orderNumber: 'MO-0004AB', buyer: { name: 'Ana Pérez', email: 'ana@example.com' },
    lines: [line(), line()], issued: [], tokens: new Map(), paidAt, now: secondsLater(1), locale: 'es',
    ...over,
  })

describe('thankYouCards right after the payment, before any card exists', () => {
  it('shows every card of the purchase, numbered, as being prepared', () => {
    const { cards } = page()

    expect(cards.map((c) => [c.position, c.name, c.token])).toEqual([
      [{ index: 1, total: 2 }, 'Gift Card $100', null],
      [{ index: 2, total: 2 }, 'Gift Card $100', null],
    ])
    expect(cards[0].sentence).toBe('Luis recibirá su gift card por correo (luis@example.com) en los próximos minutos.')
    expect(cards[0].waitingNote).toBe('La estamos preparando: su enlace aparece aquí en unos segundos.')
  })

  it('says the receipt is on its way, not sent, and asks the page to reload itself', () => {
    expect(page()).toMatchObject({ receiptSent: false, preparing: true })
  })

  it('does not hand a card the buyer delivers themself before it exists', () => {
    const { cards } = page({ lines: [line({ gc_delivery_method: 'self', gc_recipient_email: null })] })

    expect(cards[0]).toMatchObject({
      position: null,
      sentence: 'Estamos preparando la gift card para Luis.',
      token: null,
      selfDelivery: true,
    })
  })

  it('names the day a card is scheduled for', () => {
    const { cards } = page({ lines: [line({ gc_delivery_date: '2026-12-24' })] })
    expect(cards[0].sentence).toBe('Luis recibirá su gift card por correo (luis@example.com) el 24 de diciembre.')
  })

  it('addresses the card to the buyer when the line names nobody', () => {
    const { cards } = page({ lines: [line({ gc_recipient_name: null, gc_delivery_method: 'self', gc_recipient_email: null })] })
    expect(cards[0].sentence).toBe('Estamos preparando la gift card para Ana Pérez.')
  })

  it('reads in English', () => {
    const { cards } = page({ locale: 'en', lines: [line({ gc_delivery_method: 'self', gc_recipient_email: null })] })
    expect(cards[0].sentence).toBe("We are preparing Luis's gift card.")
    expect(cards[0].waitingNote).toBe('We are preparing it: its link will appear here in a few seconds.')
  })
})

describe('thankYouCards while the cards are being issued', () => {
  it('gives the first card its link and keeps the second as being prepared', () => {
    const { cards, preparing } = page({ issued: [issued(1)], tokens: new Map([['card1', 'tok-1']]), now: secondsLater(5) })

    expect(cards.map((c) => [c.position?.index, c.token, c.waitingNote])).toEqual([
      [1, 'tok-1', null],
      [2, null, 'La estamos preparando: su enlace aparece aquí en unos segundos.'],
    ])
    expect(preparing).toBe(true)
  })

  it('treats a card whose row exists but is not minted yet as being prepared', () => {
    const { cards } = page({ issued: [issued(1, { gift_card_id: null })] })
    expect(cards[0]).toMatchObject({ key: 'g1', token: null })
    expect(cards[0].waitingNote).toBeTruthy()
  })

  it('keeps reloading until the receipt has gone out too', () => {
    const tokens = new Map([['card1', 'tok-1'], ['card2', 'tok-2']])
    expect(page({ issued: [issued(1), issued(2)], tokens, now: secondsLater(9) })).toMatchObject({
      receiptSent: false, preparing: true,
    })
  })
})

describe('thankYouCards once everything is done', () => {
  const done = () =>
    page({
      issued: [issued(1, { receipt_sent_at: '2026-12-02T20:31:10.000Z' }), issued(2, { receipt_sent_at: '2026-12-02T20:31:10.000Z' })],
      tokens: new Map([['card1', 'tok-1'], ['card2', 'tok-2']]),
      now: secondsLater(11),
    })

  it('gives every card its link, says the receipt was sent and stops reloading', () => {
    const result = done()

    expect(result.cards.map((c) => [c.token, c.waitingNote])).toEqual([['tok-1', null], ['tok-2', null]])
    expect(result).toMatchObject({ receiptSent: true, preparing: false })
  })

  it('hands over a card the buyer delivers themself', () => {
    const self = { delivery_email: false, recipient_email: null, receipt_sent_at: '2026-12-02T20:31:10.000Z' }
    const { cards } = page({
      lines: [line({ gc_delivery_method: 'self', gc_recipient_email: null })],
      issued: [issued(1, self)],
      tokens: new Map([['card1', 'tok-1']]),
    })
    expect(cards[0]).toMatchObject({
      sentence: 'Aquí tienes la gift card para Luis. Envíasela cuando quieras.', token: 'tok-1', selfDelivery: true,
    })
  })
})

// Mindbody or the mail service is down: the cron finishes the purchase within
// minutes. The page must not promise "seconds" for ever, nor reload for ever.
describe('thankYouCards when a card is still missing two minutes after the payment', () => {
  it('says it is taking longer and where the card will arrive, and stops reloading', () => {
    const result = page({ issued: [issued(1)], tokens: new Map([['card1', 'tok-1']]), now: secondsLater(121) })

    expect(result.cards[1].waitingNote).toBe(
      'Está tardando más de lo normal. Su enlace te llega con el comprobante por correo en unos minutos.'
    )
    expect(result.preparing).toBe(false)
  })

  it('reads in English', () => {
    const result = page({ locale: 'en', now: secondsLater(600) })
    expect(result.cards[0].waitingNote).toBe(
      'This is taking longer than usual. Its link will reach you with the receipt by email in a few minutes.'
    )
  })

})

// An order with a service whose capture failed counts as paid for this page
// but was never charged: no card is issued until staff sort the payment out.
describe('thankYouCards for a purchase with no payment time on record', () => {
  it('does not promise the card in seconds, and does not reload', () => {
    const result = page({ paidAt: null })

    expect(result.cards[0].waitingNote).toBe(
      'Está tardando más de lo normal. Su enlace te llega con el comprobante por correo en unos minutos.'
    )
    expect(result.preparing).toBe(false)
  })
})

// The card's own row keeps the Spanish name only; the label must not change
// language when the card goes from being prepared to issued.
describe('thankYouCards naming a card on the English page', () => {
  const massage = line({ name_es: 'Masaje Relajante', name_en: 'Relaxing Massage' })

  it('uses the English name before the card exists', () => {
    expect(page({ locale: 'en', lines: [massage, massage] }).cards[0].name).toBe('Relaxing Massage')
  })

  it('keeps the English name once the card is issued', () => {
    const { cards } = page({
      locale: 'en', lines: [massage, massage],
      issued: [issued(1, { item_name: 'Masaje Relajante' })], tokens: new Map([['card1', 'tok-1']]),
    })
    expect(cards[0].name).toBe('Relaxing Massage')
  })

  it('falls back to the Spanish name when the line has no English one', () => {
    const { cards } = page({ locale: 'en', lines: [line({ name_es: 'Masaje Relajante', name_en: null })] })
    expect(cards[0].name).toBe('Masaje Relajante')
  })
})

describe('thankYouCards for a treatment gift card', () => {
  it('shows what the card holds once the card exists', () => {
    const { cards } = page({ lines: [line({ name_es: 'Gift Card de tratamientos' })], issued: [issued(1)],
      tokens: new Map([['card1', 'tok1']]), treatments: new Map([['card1', '2× Masaje Relajante · Facial Hidratante']]) })
    expect(cards[0].treatments).toBe('2× Masaje Relajante · Facial Hidratante')
  })
  it('has nothing to show for a card with no treatments, or one not issued yet', () => {
    expect(page().cards.every((c) => c.treatments == null)).toBe(true)
  })
})

describe('the value stated under a treatment gift card', () => {
  // As the checkout stores them: no catalogue item, $215.00 plus $15.05 ITBMS.
  const treatmentLine = line({ name_es: 'Gift Card de tratamientos', item_type: 'gift_card', gc_catalog_item_id: null, total_cents: 23005, tax_cents: 1505 })
  it('states the value of a treatment card, from the purchase line, and never mentions ITBMS', () => {
    expect(page({ lines: [treatmentLine] }).cards[0].valueLine).toBe('Valor de la gift card: $230.05')
    expect(page({ lines: [treatmentLine], locale: 'en' }).cards[0].valueLine).toBe('Gift card value: $230.05')
  })
  it('shows none for an experience card, a dollar card, or a treatment card with no tax', () => {
    const experience = line({ item_type: 'gift_card', gc_catalog_item_id: 'cat-exp', total_cents: 10700, tax_cents: 700 })
    const dollar = line({ item_type: 'gift_card', gc_catalog_item_id: 'cat1', total_cents: 10000, tax_cents: 0 })
    const untaxed = line({ item_type: 'gift_card', gc_catalog_item_id: null, total_cents: 10000, tax_cents: 0 })
    const { cards } = page({ lines: [experience, dollar, untaxed] })
    expect(cards.map((c) => c.valueLine ?? null)).toEqual([null, null, null])
  })
  it('counts only a gift card line with no catalogue item and tax above 0 as a treatment card', () => {
    expect(isTreatmentCardLine(treatmentLine)).toBe(true)
    expect(isTreatmentCardLine({ item_type: 'service', gc_catalog_item_id: null, tax_cents: 700 })).toBe(false)
    expect(isTreatmentCardLine({ item_type: 'gift_card', gc_catalog_item_id: 'cat-exp', tax_cents: 700 })).toBe(false)
    expect(isTreatmentCardLine({ item_type: 'gift_card', gc_catalog_item_id: null, tax_cents: 0 })).toBe(false)
  })
})

describe('thankYouCards for a card picked up at a spa', () => {
  const pickupLine = line({ gc_delivery_method: 'pickup', gc_recipient_email: null, gc_pickup_config_id: 'cfg-cde' })
  const spaNames = new Map([['cfg-cde', 'Costa del Este']])

  it('says where it is picked up before the card exists, not that the buyer hands it over', () => {
    const { cards } = page({ lines: [pickupLine], spaNames })
    expect(cards[0]).toMatchObject({
      sentence: 'Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.',
      selfDelivery: false,
      token: null,
    })
  })

  it('says the same once the card is issued, with its link', () => {
    const row = issued(1, { recipient_email: null, delivery_email: false })
    const { cards } = page({ lines: [pickupLine], issued: [row], tokens: new Map([['card1', 'tok-1']]), spaNames, now: secondsLater(5) })
    expect(cards[0]).toMatchObject({
      sentence: 'Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.',
      selfDelivery: false,
      token: 'tok-1',
    })
  })

  it('falls back to "the spa" when its name is not known', () => {
    const { cards } = page({ lines: [pickupLine], locale: 'en' })
    expect(cards[0].sentence).toBe('To pick up at the spa: we will let you know by email when it is ready.')
  })
})
