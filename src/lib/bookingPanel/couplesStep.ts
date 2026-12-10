import { COUPLES_LENGTHS, isCouplesLength, type CouplesLength } from '../booking/couples'
import type { ServiceRow } from './services'
import type { PanelMode, PanelStep } from './store'
import type { PanelTreatment } from './types'

/** The step the header shows: couples mode has three (1, 2, then 4 shown as 3); every other mode shows the step of four. */
export function panelStepNumber(mode: PanelMode, step: PanelStep): { n: number; of: number } {
  if (mode === 'couples') return { n: step === 4 ? 3 : step, of: 3 }
  return { n: step, of: 4 }
}

/** Main treatments (not add-ons) of exactly 60 or 90 minutes whose id is ticked. */
export function couplesEligible(main: readonly ServiceRow[], tickedIds: readonly number[]): ServiceRow[] {
  const ticked = new Set(tickedIds)
  return main.filter((r) => !r.isAddon && isCouplesLength(r.durationMinutes) && ticked.has(r.id))
}

/** The session lengths to offer, ascending: only those that have an eligible treatment. */
export function couplesLengths(eligible: readonly ServiceRow[]): CouplesLength[] {
  return COUPLES_LENGTHS.filter((m) => eligible.some((r) => r.durationMinutes === m))
}

/** The footer's line for two: the length once (both sit side by side), the two prices added. Null until both are chosen. */
export function couplesTotals(
  mine: PanelTreatment | null,
  companion: PanelTreatment | null,
): { minutes: number; priceCents: number } | null {
  if (!mine || !companion) return null
  return { minutes: mine.durationMinutes, priceCents: mine.priceCents + companion.priceCents }
}

/** The switch shows in book or couples mode, when the flag is on or the deep link unlocked it, and something is eligible. */
export function couplesOffered(i: { flag: boolean; unlocked: boolean; mode: PanelMode; eligibleCount: number }): boolean {
  if (!i.flag && !i.unlocked) return false
  if (i.mode !== 'book' && i.mode !== 'couples') return false
  return i.eligibleCount > 0
}
