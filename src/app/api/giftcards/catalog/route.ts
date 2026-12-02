import { NextResponse } from 'next/server'
import { getActiveCatalog, getShopSettings, itbmsCentsFor } from '@/lib/giftshop/data'
import { isTilopayConfigured } from '@/lib/payments/tilopay'
import { promoLabel } from '@/lib/giftshop/mindbodyProducts'

// Public: active catalog + shop state.
export async function GET() {
  const [settings, catalog] = await Promise.all([getShopSettings(), getActiveCatalog()])
  return NextResponse.json({
    shopEnabled: settings.shop_enabled && isTilopayConfigured(),
    whatsappDeliveryEnabled: settings.whatsapp_delivery_enabled,
    occasion: settings.occasion_slug,
    items: catalog.map((i) => {
      const sale = i.kind === 'experience' ? null : (i.sale_amount_cents ?? null)
      return {
      id: i.id,
      kind: i.kind,
      name_es: i.name_es,
      name_en: i.name_en,
      description_es: i.description_es,
      description_en: i.description_en,
      amount_cents: i.amount_cents,
      sale_amount_cents: sale,
      discount_percent: sale && Math.round(100 * (1 - sale / i.amount_cents)) >= 1 ? Math.round(100 * (1 - sale / i.amount_cents)) : null,
      // How a card sold below its value reads: 'discount' (a 100 card for 80,
      // -20%) or 'bonus' (pay 100, get 120, +20%).
      promo: sale ? promoLabel(i.amount_cents, sale) : null,
      itbms_cents: itbmsCentsFor({ kind: i.kind, amount_cents: sale ?? i.amount_cents }),
      image_url: i.image_url,
      badge_es: i.badge_es,
      badge_en: i.badge_en,
      default_design_slug: i.default_design_slug,
      }
    }),
  })
}
