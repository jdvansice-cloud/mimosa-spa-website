import type { AvailabilityDay } from './types'

export type DayPart = 'manana' | 'tarde' | 'noche'

/** Mañana before 12:00, tarde 12:00 to 16:59, noche from 17:00. `time` is HH:MM. */
export function dayPartOf(time: string): DayPart {
  const hour = Number(time.slice(0, 2))
  if (hour < 12) return 'manana'
  if (hour < 17) return 'tarde'
  return 'noche'
}

function timesFor(day: AvailabilityDay, staffId: number | null): string[] {
  return day.slots
    .filter((s) => staffId === null || s.availableStaffIds.includes(staffId))
    .map((s) => s.time)
}

/** The day's times grouped by part of the day, in the order given; only the chosen therapist's when one is set. */
export function groupTimes(day: AvailabilityDay, staffId: number | null): Record<DayPart, string[]> {
  const groups: Record<DayPart, string[]> = { manana: [], tarde: [], noche: [] }
  for (const time of timesFor(day, staffId)) groups[dayPartOf(time)].push(time)
  return groups
}

export function dayHasTimes(day: AvailabilityDay, staffId: number | null): boolean {
  return timesFor(day, staffId).length > 0
}
