import { describe, it, expect, vi, beforeEach } from 'vitest'

const flags = vi.hoisted(() => ({ giftShop: true, bag: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))

const getShopSettings = vi.hoisted(() => vi.fn())
vi.mock('@/lib/giftshop/data', () => ({ getShopSettings: () => getShopSettings() }))
vi.mock('@/lib/giftshop/treatmentOptions', () => ({ treatmentCardsEnabled: (s: unknown) => !!(s as { cards?: boolean } | null)?.cards }))
vi.mock('@/lib/payments/tilopay', () => ({ isTilopayConfigured: () => true }))
vi.mock('@/lib/orders/checkoutEnabled', () => ({ isCheckoutEnabled: async () => true }))
const homeGiftHero = vi.hoisted(() => vi.fn())
vi.mock('@/lib/home/giftHero', () => ({ homeGiftHero: (i: unknown) => homeGiftHero(i) }))

import { currentGiftHero } from './currentGiftHero'

beforeEach(() => {
  homeGiftHero.mockReset()
  getShopSettings.mockReset()
  flags.giftShop = true
  flags.bag = true
})

describe('currentGiftHero', () => {
  it('hands homeGiftHero the inputs the homepage always built, and returns its answer', async () => {
    getShopSettings.mockResolvedValue({ shop_enabled: true, occasion_slug: 'dic8', cards: true })
    homeGiftHero.mockResolvedValue({ season: 'dic8', treatments: true })
    const now = new Date('2026-12-04T17:00:00.000Z')
    expect(await currentGiftHero(now)).toEqual({ season: 'dic8', treatments: true })
    expect(homeGiftHero).toHaveBeenCalledTimes(1)
    expect(homeGiftHero).toHaveBeenCalledWith({
      launched: true,
      shopEnabled: true,
      paymentsReady: true,
      bag: true,
      checkoutEnabled: expect.any(Function),
      occasion: 'dic8',
      treatmentCards: true,
      now,
    })
  })

  it('does not read the shop settings before the shop is launched', async () => {
    flags.giftShop = false
    homeGiftHero.mockResolvedValue(null)
    expect(await currentGiftHero()).toBeNull()
    expect(getShopSettings).not.toHaveBeenCalled()
    expect(homeGiftHero).toHaveBeenCalledWith(
      expect.objectContaining({ launched: false, shopEnabled: false, occasion: undefined, treatmentCards: false }),
    )
  })

  it('does not promise treatment cards without the bag', async () => {
    flags.bag = false
    getShopSettings.mockResolvedValue({ shop_enabled: true, occasion_slug: 'navidad', cards: true })
    homeGiftHero.mockResolvedValue(null)
    await currentGiftHero()
    expect(homeGiftHero).toHaveBeenCalledWith(expect.objectContaining({ bag: false, treatmentCards: false }))
  })
})
