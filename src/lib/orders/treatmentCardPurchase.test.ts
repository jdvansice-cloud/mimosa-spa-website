import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { bookRoute, resetWorld, seedPaidCardPurchase, seedTreatmentCardPurchase, world } from '@/lib/testing/orderPipelineWorld'

// A paid treatment gift card from the pipeline to the last email, with the real
// gift card engine and the real receipt. Only what leaves the process is
// replaced (database, Mindbody, Tilopay, invoicing, mail): see
// lib/testing/orderPipelineWorld.ts.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

import { runPaidOrderPipeline } from './pipeline'
import { deliverOrder, fulfillOrder } from '@/lib/giftshop/fulfillment'

const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example')
const emails = () => world.emails.map((e) => `${e.kind} to ${e.to}`)
const cards = () => world.tables.gc_orders

const names = ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante']
const noCardChosen = 'No hay tarjeta de Mindbody elegida para gift cards de tratamientos'
// What the cron's Mindbody retry (and staff "Reintentar") does: only a failed
// card is run through the engine again, which is asked to post its sale once
// more. The engine takes the sale itself; nothing marks it as waiting first.
const retryMindbody = async () => {
  if (cards()[0].mindbody_status !== 'failed') return
  await fulfillOrder(cards()[0].id as string, undefined, { retryFailedSale: true })
}

beforeEach(() => {
  resetWorld()
  vi.stubGlobal('fetch', bookRoute)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a paid treatment gift card', () => {
  it('is issued with its treatments and no printed amount', async () => {
    seedTreatmentCardPurchase(); await run()
    expect(cards()[0]).toMatchObject({ item_kind: 'treatments', catalog_item_id: null, treatment_names: names,
      base_amount_cents: 21500, itbms_cents: 1505, total_cents: 23005, status: 'fulfilled', mindbody_status: 'registered', mindbody_error: null })
    expect(world.tables.gift_cards[0]).toMatchObject({ amount_cents: 23005, base_amount_cents: 21500, tax_cents: 1505,
      gift_treatment_names: names, print_amount: false, print_treatments: true })
  })
  it('is sold in Mindbody as the open-value card, for the full total, under its own serial', async () => {
    seedTreatmentCardPurchase(); await run()
    expect(world.giftCardSales).toEqual([{ giftCardId: 10121, amount: 230.05, barcodeId: world.tables.gift_cards[0].serial }])
  })
  it('sends one gift email, one receipt and one staff notice', async () => {
    seedTreatmentCardPurchase(); await run()
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(world.emails[2].subject).toBe('Venta online MO-0004AB: 1 gift card · $230.05')
  })
  it('keeps the promotion on the card', async () => {
    seedTreatmentCardPurchase({ name_es: 'Promo Navidad', gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad' })
    world.tables.promotions = [{ id: 'p1' }]
    await run()
    expect(world.tables.gift_cards[0]).toMatchObject({ promotion_id: 'p1', promotion_name: 'Promo Navidad' })
  })
  it('is still issued, with the promotion name, when the promotion was deleted after payment', async () => {
    seedTreatmentCardPurchase({ name_es: 'Promo Navidad', gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad' })
    world.tables.promotions = []
    await run()
    expect(cards()[0].status).toBe('fulfilled')
    expect(world.tables.gift_cards[0].promotion_name).toBe('Promo Navidad')
    expect(world.tables.gift_cards[0].promotion_id ?? null).toBeNull()
    expect(emails().filter((e) => e.startsWith('gift'))).toHaveLength(1)
  })
  it('sells and sends nothing twice when the finished purchase is run again', async () => {
    seedTreatmentCardPurchase(); await run()
    const afterFirst = emails()
    await run()
    expect(afterFirst).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(emails()).toEqual(afterFirst)
    expect(world.giftCardSales).toHaveLength(1)
  })
  it('is issued and emailed, and left failed for a retry, when no Mindbody card is chosen', async () => {
    seedTreatmentCardPurchase(); world.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = null; await run()
    expect(cards()[0]).toMatchObject({ status: 'fulfilled', mindbody_status: 'failed', mindbody_attempts: 1, mindbody_error: noCardChosen })
    expect(world.tables.gift_cards).toHaveLength(1)
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(world.giftCardSales).toEqual([])
  })
  it('is left failed, saying so, when the setting cannot be read', async () => {
    seedTreatmentCardPurchase()
    // The cached copy holds the defaults; the fresh read is not answered.
    world.cached['gc-shop-settings'] = { ...world.tables.gc_shop_settings[0], treatments_mindbody_giftcard_id: null }
    world.failedReads = ['gc_shop_settings']
    await run()
    expect(cards()[0]).toMatchObject({ status: 'fulfilled', mindbody_status: 'failed', mindbody_attempts: 1 })
    expect(String(cards()[0].mindbody_error)).toMatch(/^No se pudo leer la tarjeta de Mindbody elegida para gift cards de tratamientos/)
    expect(world.giftCardSales).toEqual([])
  })
  it('is sold with the card the setting holds now, even when the cached settings still say none', async () => {
    seedTreatmentCardPurchase()
    world.cached['gc-shop-settings'] = { ...world.tables.gc_shop_settings[0], treatments_mindbody_giftcard_id: null }
    await run()
    expect(cards()[0]).toMatchObject({ mindbody_status: 'registered', mindbody_error: null })
    expect(world.giftCardSales).toEqual([{ giftCardId: 10121, amount: 230.05, barcodeId: world.tables.gift_cards[0].serial }])
  })
  it('is registered exactly once, and nothing is sent again, when the card is chosen after it failed', async () => {
    seedTreatmentCardPurchase(); world.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = null; await run()
    const afterFirst = emails()
    world.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = 10121
    await retryMindbody()
    await retryMindbody()
    await run()
    expect(cards()[0]).toMatchObject({ mindbody_status: 'registered', mindbody_error: null })
    expect(world.giftCardSales).toHaveLength(1)
    expect(world.giftCardSales[0]).toMatchObject({ giftCardId: 10121, amount: 230.05 })
    expect(emails()).toEqual(afterFirst)
  })
  it('is sold in Mindbody with no recipient email and no message; a dollar card still carries both', async () => {
    seedTreatmentCardPurchase({ gc_message: 'Feliz cumpleaños' }); await run()
    expect(world.giftCardSales).toHaveLength(1)
    expect(world.giftCardSales[0]).not.toHaveProperty('recipientEmail')
    expect(world.giftCardSales[0]).not.toHaveProperty('giftMessage')

    resetWorld(); seedPaidCardPurchase(1); world.tables.order_items[0].gc_message = 'Feliz cumpleaños'; await run()
    expect(world.giftCardSales).toEqual([
      expect.objectContaining({ giftCardId: 555, recipientEmail: 'luis@example.com', giftMessage: 'Feliz cumpleaños' }),
    ])
  })
  it('goes by WhatsApp like a dollar card: the same message, with no amount', async () => {
    const alarm = vi.spyOn(console, 'error').mockImplementation(() => {})
    const askForWhatsapp = () => {
      world.watiConfigured = true
      world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
      Object.assign(cards()[0], { delivery_whatsapp: true, recipient_phone: '50766123456', whatsapp_sent_at: null })
    }

    for (const seedPurchase of [() => seedTreatmentCardPurchase(), () => seedPaidCardPurchase(1)]) {
      resetWorld(); seedPurchase(); await run(); askForWhatsapp()
      await deliverOrder(cards()[0].id as string)

      expect(world.whatsapps).toEqual([{ phone: '50766123456', template: 'giftcard_entrega_b', secret: true, timeoutMs: 10_000, parameters: [
        { name: 'nombre', value: 'Luis' },
        { name: 'remitente', value: 'Ana Pérez' },
        { name: 'tarjeta', value: world.tables.gift_cards[0].view_token },
      ] }])
      expect(world.tables.gift_cards[0].view_token).toBeTruthy()
      expect(cards()[0]).toMatchObject({ whatsapp_error: null })
      expect(cards()[0].whatsapp_sent_at).not.toBeNull()
    }
    expect(alarm).not.toHaveBeenCalledWith(expect.stringMatching(/^ALARM/))
  })
  // The whole path once, from the bag's line to the phone: the buyer asked for
  // WhatsApp at checkout, and the card goes out on the run that issues it.
  describe('bought for WhatsApp delivery', () => {
    const NOTICE = 'No pudimos entregar tu Gift Card por WhatsApp'
    const seedForWhatsapp = () => {
      seedTreatmentCardPurchase({ gc_delivery_method: 'whatsapp', gc_recipient_email: null, gc_recipient_phone: '50766123456' })
      world.watiConfigured = true
      world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    }

    it('goes to the recipient\'s WhatsApp on the run that issues it, with no gift email', async () => {
      seedForWhatsapp(); await run()

      expect(cards()[0]).toMatchObject({ status: 'fulfilled', delivery_whatsapp: true, recipient_phone: '50766123456', whatsapp_error: null })
      expect(cards()[0].whatsapp_sent_at).not.toBeNull()
      expect(world.whatsapps).toEqual([{ phone: '50766123456', template: 'giftcard_entrega_b', secret: true, timeoutMs: 10_000, parameters: [
        { name: 'nombre', value: 'Luis' },
        { name: 'remitente', value: 'Ana Pérez' },
        { name: 'tarjeta', value: world.tables.gift_cards[0].view_token },
      ] }])
      expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    })

    it('still gives the buyer the receipt, and tells them, when WATI refuses the message on that run', async () => {
      seedForWhatsapp()
      world.watiRefuses = true
      await run()

      expect(cards()[0]).toMatchObject({ status: 'fulfilled', whatsapp_sent_at: null, whatsapp_error: 'Template not found' })
      expect(cards()[0].whatsapp_failure_notified_at).not.toBeNull()
      const toBuyer = world.emails.filter((mail) => mail.to === 'ana@example.com').map((mail) => mail.subject)
      expect(toBuyer).toHaveLength(2)
      expect(toBuyer).toContain(NOTICE)
      const notice = world.emails.find((mail) => mail.subject === NOTICE)!
      expect(notice.html).toContain(`https://mimosa.example/gift/${world.tables.gift_cards[0].view_token}`)
      expect(notice.html).not.toMatch(/\$\s?\d/)
    })

    it('is not sent, and the purchase goes through, while the delivery is off', async () => {
      seedForWhatsapp()
      world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = false
      await run()

      expect(cards()[0]).toMatchObject({ status: 'fulfilled', whatsapp_sent_at: null, whatsapp_error: null })
      expect(world.whatsapps).toEqual([])
      expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    })
  })

  it('records it when Mindbody gives the card another value', async () => {
    // The mismatch is also raised as an alarm on the console; the test reads the order.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    seedTreatmentCardPurchase(); world.giftCardSaleValue = 200; await run()
    expect(String(cards()[0].mindbody_error)).toMatch(/^Valor distinto: .* dice 230\.05 y Mindbody la emitió por 200\.00 \(gift card 10121\)$/)
    expect(cards()[0].mindbody_status).toBe('registered')
  })
})
