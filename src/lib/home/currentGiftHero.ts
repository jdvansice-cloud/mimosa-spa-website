import { FEATURES } from '@/lib/nav'
import { homeGiftHero } from '@/lib/home/giftHero'
import { getShopSettings } from '@/lib/giftshop/data'
import { treatmentCardsEnabled } from '@/lib/giftshop/treatmentOptions'
import { isTilopayConfigured } from '@/lib/payments/tilopay'
import { isCheckoutEnabled } from '@/lib/orders/checkoutEnabled'

/**
 * The gift hero the homepage shows right now, or null for the booking hero.
 * During a gift season the first screen sells gift cards (the owner picks the
 * campaign in the shop admin). The settings are read only once the shop is launched.
 */
export async function currentGiftHero(now: Date = new Date()) {
  const shop = FEATURES.giftShop ? await getShopSettings() : null
  return homeGiftHero({
    launched: FEATURES.giftShop,
    shopEnabled: !!shop?.shop_enabled,
    paymentsReady: isTilopayConfigured(),
    bag: FEATURES.bag,
    checkoutEnabled: isCheckoutEnabled,
    occasion: shop?.occasion_slug,
    treatmentCards: FEATURES.bag && treatmentCardsEnabled(shop),
    now,
  })
}
