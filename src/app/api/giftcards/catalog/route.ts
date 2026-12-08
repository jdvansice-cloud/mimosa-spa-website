import { NextRequest, NextResponse } from 'next/server'
import { getActiveCatalog, getShopSettings, giftshopAdminClient, itbmsCentsFor } from '@/lib/giftshop/data'
import { isTilopayConfigured } from '@/lib/payments/tilopay'
import { treatmentCardsEnabled } from '@/lib/giftshop/treatmentOptions'
import { soldOnOf, type SoldOn } from '@/lib/giftshop/mindbodyProducts'
import { senderNameAvailable } from '@/lib/giftshop/senderName'
import { isCheckoutEnabled } from '@/lib/orders/checkoutEnabled'
import { FEATURES } from '@/lib/nav'

// Public: active catalog + shop state. `?page=privilege` returns the cards
// offered on the Privilege page; the default is the gift card shop.
// `shopEnabled` is what the shop page, the Privilege page and the promotions
// list go by: true only when a card can really be paid for. With the bag on,
// cards are paid through POST /api/checkout, which refuses every payment while
// the bag's online payment is switched off, so that switch counts here too
// (off, never set or not read: closed). With the bag off it is not asked.
export async function GET(request: NextRequest) {
  const page: SoldOn = request.nextUrl.searchParams.get('page') === 'privilege' ? 'privilege' : 'giftcards'
  const [settings, catalog, paymentOn, senderName] = await Promise.all([
    getShopSettings(),
    getActiveCatalog(),
    FEATURES.bag ? isCheckoutEnabled() : true,
    // Checked here, live, and not with the cached settings (which the cron and card issuing also read). Never throws; false on any failure.
    page === 'giftcards' ? senderNameAvailable(giftshopAdminClient()) : false,
  ])
  return NextResponse.json({
    shopEnabled: settings.shop_enabled && isTilopayConfigured() && paymentOn,
    whatsappDeliveryEnabled: settings.whatsapp_delivery_enabled,
    occasion: settings.occasion_slug,
    treatmentCards: page === 'giftcards' && treatmentCardsEnabled(settings),
    // The spas where a physical card can be picked up; none on the Privilege page.
    pickupBranches: page === 'giftcards' ? settings.pickupBranches ?? [] : [],
    // Whether the shop can ask "De parte de"; the Privilege page never does.
    senderNameEnabled: senderName,
    items: catalog
      .filter((i) => soldOnOf(i.sold_on) === page)
      .map((i) => {
        // A card can cost less than it is worth ("compra 100, recibe 120"):
        // amount_cents is the value, sale_amount_cents what the buyer pays.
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
          itbms_cents: itbmsCentsFor({ kind: i.kind, amount_cents: sale ?? i.amount_cents }),
          image_url: i.image_url,
          badge_es: i.badge_es,
          badge_en: i.badge_en,
          default_design_slug: i.default_design_slug,
          // The shop's preview shows the expiry the card will get.
          validity_months: (i as { validity_months?: number | null }).validity_months ?? null,
        }
      }),
  })
}
