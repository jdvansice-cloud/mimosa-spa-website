import type { AvailabilityDay, PanelStaff, PanelTreatment } from './types'

/** The therapists route answers 400 past this many treatment ids. */
export const STAFF_QUERY_MAX_IDS = 8

/** The `staff` list of `GET /api/booking/therapists`, well-formed rows only. */
export function toPanelStaffList(data: unknown): PanelStaff[] {
  const list = (data as { staff?: unknown } | null)?.staff
  if (!Array.isArray(list)) return []
  const out: PanelStaff[] = []
  for (const s of list) {
    const o = (s ?? {}) as Record<string, unknown>
    if (typeof o.id !== 'number' || !Number.isFinite(o.id) || typeof o.name !== 'string' || !o.name.trim()) continue
    out.push({ id: o.id, name: o.name, imageUrl: typeof o.imageUrl === 'string' && o.imageUrl ? o.imageUrl : null })
  }
  return out
}

/**
 * The ids a therapist must be able to do: every treatment and add-on, since
 * the booking gives them all to the same person. Sorted, so the same
 * appointment always reads the same cached list.
 */
export function staffQueryIds(treatments: PanelTreatment[], addons: PanelTreatment[]): number[] {
  return [...new Set([...treatments, ...addons].map((x) => x.id))].sort((a, b) => a - b)
}

/** "Con mi terapeuta": the qualified staff who have at least one time in the loaded days. */
export function therapistsWithTimes(qualified: PanelStaff[], days: AvailabilityDay[]): PanelStaff[] {
  const free = new Set<number>()
  for (const d of days) for (const s of d.slots) for (const id of s.availableStaffIds) free.add(id)
  return qualified.filter((s) => free.has(s.id))
}

/**
 * The list with the chosen therapist kept in it (first) when they have no time
 * in the loaded days, e.g. last appointment's therapist in reschedule mode, so
 * the choice stays visible and can be changed. Uses the qualified entry when
 * there is one (it carries the photo).
 */
export function withSelected(list: PanelStaff[], qualified: PanelStaff[], selected: PanelStaff | null): PanelStaff[] {
  if (!selected || list.some((s) => s.id === selected.id)) return list
  return [qualified.find((s) => s.id === selected.id) ?? selected, ...list]
}

/** The `booking_step_staff` meta, sent when the client leaves step 3. */
export function staffStepMeta(
  choice: 'mine' | 'best',
  staffId: number | null,
  lastOfferedId: number | null,
): { choice: 'mine' | 'best'; lastTherapistOffered: boolean; lastTherapistKept: boolean } {
  const offered = lastOfferedId !== null
  return {
    choice,
    lastTherapistOffered: offered,
    lastTherapistKept: offered && choice === 'mine' && staffId === lastOfferedId,
  }
}

/** The avatar letters when Mindbody has no photo: "AN" for Ana, "ML" for María López. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const letters = words.length === 1 ? words[0].slice(0, 2) : `${words[0][0]}${words[1][0]}`
  return letters.toUpperCase()
}
