import { track } from '@/lib/track'
import type { GiftSeason } from '@/lib/home/giftHero'

/** The event a click on a homepage hero button is recorded as. */
export const HERO_CLICK = 'hero_click'

export type HeroClick =
  | { hero: 'gift'; season: GiftSeason; button: 'gift' | 'book' }
  | { hero: 'booking'; button: 'book' | 'menu' }

/**
 * Records a click on a homepage hero button, naming the hero that was showing,
 * in the site's own event store (web_events) and the page's data layer. Like
 * every report on the site it never throws and never waits, so it cannot hold
 * up the click it reports. Nothing is sent from localhost.
 */
export function reportHeroClick(locale: string, click: HeroClick) {
  track(HERO_CLICK, { locale, meta: { ...click } })
}
