// Test-only: one order of the standalone gift card shop, and the shop it was
// bought in, for tests that run the real card engine on the in-memory world
// (lib/testing/orderPipelineWorld.ts). Nothing under src/ outside *.test.ts
// imports this.

import { world } from './orderPipelineWorld'

export const PAID_AT = '2026-12-04T15:00:00.000Z'

/** A $100 card for Luis bought in the standalone shop with a Visa. It names no branch: the shop's is used. */
export const shopOrder = (over: Record<string, unknown> = {}) => ({
  id: 'gc1',
  order_number: 'GC261204-A1B2C3',
  status: 'paid',
  catalog_item_id: 'cat1',
  item_kind: 'monetary',
  item_name: 'Gift Card $100',
  base_amount_cents: 10000,
  itbms_cents: 0,
  total_cents: 10000,
  face_value_cents: 10000,
  currency: 'USD',
  buyer_name: 'Ana Pérez',
  buyer_email: 'ana@example.com',
  buyer_phone: null,
  buyer_country: 'PA',
  recipient_name: 'Luis',
  recipient_email: 'luis@example.com',
  recipient_phone: null,
  gift_message: null,
  delivery_email: true,
  delivery_whatsapp: false,
  scheduled_send_at: null,
  email_sent_at: null,
  receipt_sent_at: null,
  whatsapp_sent_at: null,
  whatsapp_error: null,
  whatsapp_delivered_at: null,
  whatsapp_failure_notified_at: null,
  design_slug: 'general',
  locale: 'es',
  tilopay_tpt: '6590904',
  tilopay_method: '||Visa|4242',
  paid_at: PAID_AT,
  gift_card_id: null,
  bonus_card_id: null,
  fulfilled_at: null,
  fulfillment_error: null,
  mindbody_location_id: null,
  mindbody_status: 'pending',
  mindbody_error: null,
  mindbody_attempts: 0,
  mindbody_registered_at: null,
  ...over,
})

/** The same order with its card issued, sold in Mindbody, and every email sent. */
export const finishedOrder = (over: Record<string, unknown> = {}) =>
  shopOrder({
    status: 'fulfilled',
    gift_card_id: 'card1',
    fulfilled_at: PAID_AT,
    mindbody_status: 'registered',
    mindbody_registered_at: PAID_AT,
    email_sent_at: PAID_AT,
    receipt_sent_at: PAID_AT,
    ...over,
  })

/** The card of `finishedOrder`. */
export const issuedCard = () => ({
  id: 'card1',
  serial: 'MO000042',
  amount_cents: 10000,
  view_token: 'tok-card1',
  mindbody_barcode_id: null,
  mindbody_location_id: 2,
  gift_card_serial_config_id: 'cfg-online',
})

/** The shop as the owner set it up: its own serial series, branch 2, and an address for staff notices. */
export function seedShop(order: Record<string, unknown>, cards: Array<Record<string, unknown>> = []): void {
  world.tables = {
    gc_orders: [order],
    gift_cards: cards,
    gc_catalog_items: [{ id: 'cat1', kind: 'monetary', mindbody_giftcard_id: 555, mindbody_layout_id: null }],
    gc_shop_settings: [{
      id: 1,
      shop_enabled: true,
      serial_config_id: 'cfg-online',
      hero_banner_es: null,
      hero_banner_en: null,
      occasion_slug: null,
      default_mindbody_location_id: 2,
      whatsapp_delivery_enabled: false,
      notify_email: 'ventas@mimosa.example',
      updated_at: '2026-12-01T15:00:00.000Z',
    }],
    bonus_rules: [],
  }
}
