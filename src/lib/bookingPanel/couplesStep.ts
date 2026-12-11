import { COUPLES_LENGTHS, couplePairs, isCouplesLength, type CouplesLength } from '../booking/couples'
import type { Resource } from './resourceCache'
import type { ServiceRow } from './services'
import type { PanelMode } from './store'
import type { AvailabilityDay, PanelStaff, PanelTreatment } from './types'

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
  extras?: { mine: PanelTreatment | null; companion: PanelTreatment | null },
): { minutes: number; priceCents: number } | null {
  if (!mine || !companion) return null
  // Both add-ons share one length and sit side by side, so the length counts once; each price counts.
  const length = extras?.mine?.durationMinutes ?? extras?.companion?.durationMinutes ?? 0
  const extraCents = (extras?.mine?.priceCents ?? 0) + (extras?.companion?.priceCents ?? 0)
  return { minutes: mine.durationMinutes + length, priceCents: mine.priceCents + companion.priceCents + extraCents }
}

/** "Siguiente" on the add-on step for two: no extra, or both add-ons chosen at exactly that length. */
export function couplesAddonsReady(extra: number, mine: PanelTreatment | null, companion: PanelTreatment | null): boolean {
  if (extra === 0) return true
  return !!mine && !!companion && mine.durationMinutes === extra && companion.durationMinutes === extra
}

/**
 * The switch shows in book or couples mode, when the flag is on or the deep link unlocked it.
 * In book mode only once something is eligible; in couples mode always (also while the ticked
 * treatments load or after their read failed), so "Para mí" is always a way back.
 */
export function couplesOffered(i: { flag: boolean; unlocked: boolean; mode: PanelMode; eligibleCount: number }): boolean {
  if (!i.flag && !i.unlocked) return false
  if (i.mode !== 'book' && i.mode !== 'couples') return false
  return i.mode === 'couples' || i.eligibleCount > 0
}

/** Only the times with at least one pair (§8.1). A day left without times goes. Slots keep their availableStaffIds. */
export function couplesDays(days: AvailabilityDay[], ableA: readonly number[], ableB: readonly number[]): AvailabilityDay[] {
  const out: AvailabilityDay[] = []
  for (const d of days) {
    const slots = d.slots.filter((s) => couplePairs(s.availableStaffIds, ableA, ableB).length > 0)
    if (slots.length > 0) out.push({ ...d, slots })
  }
  return out
}

export type CouplesAble =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; ableA: number[]; ableB: number[] }

/**
 * Step 4 for two: who can do each person's treatment, from the two therapists reads
 * (undefined while one is out). Failed as soon as either read failed, else loading
 * while either is out, so the times for two are never shown unfiltered.
 */
export function couplesAble(
  mine: Resource<PanelStaff[]> | undefined,
  companion: Resource<PanelStaff[]> | undefined,
): CouplesAble {
  if (mine?.status === 'error' || companion?.status === 'error') return { status: 'failed' }
  if (mine === undefined || companion === undefined) return { status: 'loading' }
  return { status: 'ready', ableA: mine.value.map((p) => p.id), ableB: companion.value.map((p) => p.id) }
}
