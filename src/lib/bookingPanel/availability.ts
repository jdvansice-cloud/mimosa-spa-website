import { panelTotals } from './treatmentStep'
import type { AvailabilityDay, AvailabilitySlot, PanelTreatment } from './types'

/** What `/api/mindbody/availability` is asked for: `duration` is the minutes of every service together. */
export interface AvailabilityQuery {
  locationId: number
  serviceIds: number[]
  minutes: number
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^\d{2}:\d{2}$/

/** The route's `availableDates` as panel days (date, then each slot's time and free therapists). */
export function toAvailabilityDays(data: unknown): AvailabilityDay[] {
  const list = (data as { availableDates?: unknown } | null)?.availableDates
  if (!Array.isArray(list)) return []
  const days: AvailabilityDay[] = []
  for (const d of list) {
    const date = (d as { date?: unknown } | null)?.date
    if (typeof date !== 'string' || !DATE.test(date)) continue
    const raw = (d as { slots?: unknown }).slots
    const slots: AvailabilitySlot[] = []
    for (const s of Array.isArray(raw) ? raw : []) {
      const time = (s as { time?: unknown } | null)?.time
      if (typeof time !== 'string' || !TIME.test(time)) continue
      const ids = (s as { availableStaffIds?: unknown }).availableStaffIds
      slots.push({
        time,
        availableStaffIds: Array.isArray(ids)
          ? ids.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
          : [],
      })
    }
    if (slots.length > 0) days.push({ date, slots })
  }
  return days
}

/** The availability question for this appointment, or null while something it needs is missing. */
export function availabilityQuery(
  locationId: number | null,
  treatments: PanelTreatment[],
  addons: PanelTreatment[],
): AvailabilityQuery | null {
  if (locationId === null || treatments.length === 0) return null
  const { minutes } = panelTotals(treatments, addons)
  if (minutes <= 0) return null
  return { locationId, serviceIds: [...new Set([...treatments, ...addons].map((x) => x.id))], minutes }
}

/**
 * R2: an appointment reopened from a bag saved before the panel existed reads
 * 0 minutes. Fill those from the spa's own list by id. Returns the same array
 * when nothing changes, so a caller can tell there is nothing to write.
 */
export function fillDurations(
  items: PanelTreatment[],
  rows: readonly Pick<PanelTreatment, 'id' | 'durationMinutes'>[],
): PanelTreatment[] {
  let changed = false
  const out = items.map((x) => {
    if (x.durationMinutes > 0) return x
    const minutes = rows.find((r) => r.id === x.id)?.durationMinutes ?? 0
    if (minutes <= 0) return x
    changed = true
    return { ...x, durationMinutes: minutes }
  })
  return changed ? out : items
}
