import { describe, it, expect, vi } from 'vitest'
import { giftHeroSeason, homeGiftHero } from './giftHero'

// Noon in Panama on the given day.
const day = (iso: string) => new Date(`${iso}T17:00:00.000Z`)
const on = (occasion: string | null, iso: string, shopOpen = true) => giftHeroSeason({ shopOpen, occasion, now: day(iso) })

describe('which gift hero the homepage shows', () => {
  it('shows a campaign inside its season', () => {
    expect(on('dic8', '2026-12-04')).toBe('dic8')
    expect(on('navidad', '2026-12-04')).toBe('navidad')
    expect(on('feb14', '2027-02-01')).toBe('feb14')
  })
  it('turns Día de la Madre into Navidad the day after', () => {
    expect(on('dic8', '2026-12-08')).toBe('dic8')
    expect(on('dic8', '2026-12-09')).toBe('navidad')
    expect(on('dic8', '2026-12-25')).toBe('navidad')
    expect(on('dic8', '2026-12-26')).toBeNull()
  })
  it('shows nothing outside the season, even with the campaign still chosen', () => {
    expect(on('navidad', '2026-10-14')).toBeNull()
    expect(on('navidad', '2026-10-15')).toBe('navidad')
    expect(on('navidad', '2026-12-26')).toBeNull()
    expect(on('navidad', '2027-06-01')).toBeNull()
    expect(on('feb14', '2027-01-01')).toBeNull()
    expect(on('feb14', '2027-01-02')).toBe('feb14')
    expect(on('feb14', '2027-02-14')).toBe('feb14')
    expect(on('feb14', '2027-02-15')).toBeNull()
  })
  it('counts the day in Panama, not in UTC', () => {
    // 11:30 pm on 8 Dec in Panama is 04:30 UTC on 9 Dec.
    expect(giftHeroSeason({ shopOpen: true, occasion: 'dic8', now: new Date('2026-12-09T04:30:00.000Z') })).toBe('dic8')
    expect(giftHeroSeason({ shopOpen: true, occasion: 'dic8', now: new Date('2026-12-09T05:00:00.000Z') })).toBe('navidad')
  })
  it('shows nothing with the shop closed, no campaign, or a campaign it does not know', () => {
    expect(on('dic8', '2026-12-04', false)).toBeNull()
    expect(on(null, '2026-12-04')).toBeNull()
    expect(on('', '2026-12-04')).toBeNull()
    expect(on('halloween', '2026-12-04')).toBeNull()
  })
})

describe('the hero the homepage chooses', () => {
  const switchOn = async () => true
  const open = {
    launched: true, shopEnabled: true, paymentsReady: true, bag: true, checkoutEnabled: switchOn,
    occasion: 'dic8', treatmentCards: true, now: day('2026-12-04'),
  }
  it('is the gift hero when the shop is launched, open, can take payments and a campaign is in season', async () => {
    expect(await homeGiftHero(open)).toEqual({ season: 'dic8', treatments: true })
  })
  it('does not promise treatments when treatment cards are not on sale', async () => {
    expect(await homeGiftHero({ ...open, treatmentCards: false })).toEqual({ season: 'dic8', treatments: false })
  })
  it('is today’s hero when any one of the three switches is off', async () => {
    expect(await homeGiftHero({ ...open, launched: false })).toBeNull()
    expect(await homeGiftHero({ ...open, shopEnabled: false })).toBeNull()
    expect(await homeGiftHero({ ...open, paymentsReady: false })).toBeNull()
  })
  it('is today’s hero with no campaign or outside its season', async () => {
    expect(await homeGiftHero({ ...open, occasion: null })).toBeNull()
    expect(await homeGiftHero({ ...open, now: day('2026-12-26') })).toBeNull()
  })
  // With the bag on, cards are paid through the bag's checkout, which has its
  // own switch: with it off every payment is refused, so nothing is advertised.
  it('is today’s hero when cards are paid through the bag and the bag’s online payment is switched off', async () => {
    expect(await homeGiftHero({ ...open, checkoutEnabled: async () => false })).toBeNull()
  })
  it('does not depend on the bag’s payment switch while the bag is off', async () => {
    const asked = vi.fn(async () => false)
    expect(await homeGiftHero({ ...open, bag: false, checkoutEnabled: asked })).toEqual({ season: 'dic8', treatments: true })
    expect(asked).not.toHaveBeenCalled()
  })
  it('does not ask for the bag’s payment switch when no gift hero would show anyway', async () => {
    const asked = vi.fn(switchOn)
    await homeGiftHero({ ...open, occasion: null, checkoutEnabled: asked })
    await homeGiftHero({ ...open, shopEnabled: false, checkoutEnabled: asked })
    await homeGiftHero({ ...open, now: day('2027-06-01'), checkoutEnabled: asked })
    expect(asked).not.toHaveBeenCalled()
  })
})
