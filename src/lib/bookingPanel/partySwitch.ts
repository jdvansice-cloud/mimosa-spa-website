import { track } from '@/lib/track'
import type { PanelEntry } from './store'

/** The event a tap on step 1's "Para mí / Para dos" is recorded as. */
export const PARTY_SWITCH = 'party_switch'

export interface PartySwitchTap {
  /** The side tapped: 'two' = "Para dos", 'one' = back to "Para mí". */
  party: 'one' | 'two'
  /** Where the panel was opened from. */
  entry: PanelEntry
  /** How many treatments were offered for two at that moment. */
  eligible: number
  locationId?: number
}

/**
 * Records a tap on "Para mí / Para dos" in the site's own event store
 * (web_events) and the page's data layer. The funnel names a couple only from
 * the step after the treatment, so this is the one trace of a visitor who
 * tries "Para dos" and leaves. Never throws, never waits; nothing is sent
 * from localhost.
 */
export function reportPartySwitch(locale: string, tap: PartySwitchTap) {
  const { locationId, ...meta } = tap
  track(PARTY_SWITCH, { locale, locationId, meta })
}
