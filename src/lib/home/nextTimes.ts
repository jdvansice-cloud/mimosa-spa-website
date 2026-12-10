// The next free time on each homepage card, for one spa. Staff and schedule are
// read once; each card is then cut with the booking page's own slot rule and the
// panel's qualified-staff filter, so the chip matches what the panel offers.
import { freeItemsFromSchedule, slotDaysFromItems, type ScheduleStaff } from '@/lib/booking/slots'
import { qualifiedOnly } from '@/lib/bookingPanel/dateTimeStep'
import type { AvailabilityDay } from '@/lib/bookingPanel/types'

export type NextTime = { date: string; time: string }

export const HOME_TIMES_TAG = 'home-next-times'

const PANAMA_OFFSET_MS = -5 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

function panamaDate(now: Date, plusDays = 0): string {
  return new Date(now.getTime() + PANAMA_OFFSET_MS + plusDays * DAY_MS).toISOString().slice(0, 10)
}

export function lookaheadDates(now: Date): { start: string; end: string } {
  return { start: panamaDate(now), end: panamaDate(now, 6) }
}

export function firstFreeSlot(
  days: AvailabilityDay[],
  qualifiedIds: readonly number[] | null,
  until?: string
): NextTime | null {
  let best: NextTime | null = null
  for (const d of qualifiedOnly(days, qualifiedIds)) {
    if (until !== undefined && d.date > until) continue
    for (const s of d.slots) {
      if (!best || d.date < best.date || (d.date === best.date && s.time < best.time)) {
        best = { date: d.date, time: s.time }
      }
    }
  }
  return best
}

const WEEKDAYS = {
  es: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
} as const

function clock(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const suffix = h >= 12 ? 'pm' : 'am'
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${suffix}`
}

export function timeChipLabel(t: NextTime, now: Date, locale: 'es' | 'en'): string {
  const when = clock(t.time)
  if (t.date === panamaDate(now)) return `${locale === 'es' ? 'Hoy' : 'Today'} ${when}`
  if (t.date === panamaDate(now, 1)) return `${locale === 'es' ? 'Mañana' : 'Tomorrow'} ${when}`
  const [y, mo, d] = t.date.split('-').map(Number)
  const weekday = WEEKDAYS[locale][new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]
  return `${weekday} ${d} · ${when}`
}

export interface NextTimesDeps {
  getStaff(locationId: number): Promise<{ Id: number; AppointmentTrn?: boolean }[]>
  getScheduleItems(p: { locationIds: number[]; staffIds: number[]; startDate: string; endDate: string }): Promise<ScheduleStaff[]>
  getOffered(locationId: number): Promise<{ id: number; minutes: number }[]>
  getQualifiedIds(locationId: number, serviceIds: number[]): Promise<number[]>
  now(): Date
}

export interface NextTimesInput {
  locationId: number
  treatments: { id: number; minutes: number }[]
  promotions: { id: string; serviceIds: number[]; fallbackMinutes: number | null; validUntil: string }[]
}

export interface NextTimesAnswer {
  locationId: number
  at: string
  offered: number[] | null
  treatments: Record<string, NextTime | null>
  promotions: Record<string, NextTime | null>
}

export async function computeNextTimes(deps: NextTimesDeps, input: NextTimesInput): Promise<NextTimesAnswer> {
  const { locationId } = input
  const now = deps.now()

  // Staff and schedule errors propagate: the caller must not cache a failed read.
  const staff = (await deps.getStaff(locationId)).filter((s) => s.Id > 0 && s.AppointmentTrn !== false)

  let offeredList: { id: number; minutes: number }[] | null
  try {
    offeredList = await deps.getOffered(locationId)
  } catch {
    offeredList = null
  }
  const offeredMinutes = new Map<number, number>()
  for (const o of offeredList ?? []) offeredMinutes.set(o.id, o.minutes)

  const answer: NextTimesAnswer = {
    locationId,
    at: now.toISOString(),
    offered: offeredList ? offeredList.map((o) => o.id) : null,
    treatments: {},
    promotions: {},
  }

  const staffIds = staff.map((s) => s.Id)
  let items: ReturnType<typeof freeItemsFromSchedule>['items'] = []
  if (staffIds.length > 0) {
    const { start, end } = lookaheadDates(now)
    const schedule = await deps.getScheduleItems({ locationIds: [locationId], staffIds, startDate: start, endDate: end })
    items = freeItemsFromSchedule(schedule, { locationId, firstServiceId: 0, trackResources: false }).items
  }

  async function qualified(serviceIds: number[]): Promise<number[] | null> {
    try {
      return await deps.getQualifiedIds(locationId, serviceIds)
    } catch {
      return null
    }
  }

  async function nextFor(minutes: number | null, serviceIds: number[], until?: string): Promise<NextTime | null> {
    if (staffIds.length === 0 || minutes === null || !(minutes > 0)) return null
    const days = slotDaysFromItems(items, { durationMinutes: minutes, now })
    return firstFreeSlot(days, await qualified(serviceIds), until)
  }

  for (const t of input.treatments) {
    const minutes = t.minutes > 0 ? t.minutes : (offeredMinutes.get(t.id) ?? null)
    answer.treatments[String(t.id)] = await nextFor(minutes, [t.id])
  }

  for (const p of input.promotions) {
    const lengths = p.serviceIds.map((id) => offeredMinutes.get(id))
    const summed = p.serviceIds.length > 0 && lengths.every((m) => m !== undefined && m > 0)
      ? lengths.reduce<number>((a, m) => a + (m as number), 0)
      : null
    answer.promotions[p.id] = await nextFor(summed ?? p.fallbackMinutes, p.serviceIds, p.validUntil)
  }

  return answer
}
