// The next free time on each homepage card, for one spa. Staff and schedule are
// read once, and each treatment's qualified list once (in parallel); each card
// is then cut with the booking page's own slot rule and the panel's
// qualified-staff filter, so the chip matches what the panel offers.
import { freeItemsFromSchedule, slotDaysFromItems, type ScheduleStaff } from '@/lib/booking/slots'
import { qualifiedOnly } from '@/lib/bookingPanel/dateTimeStep'
import type { AvailabilityDay } from '@/lib/bookingPanel/types'
import { visibleCards } from './stripActions'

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

/**
 * The time's start is before now on Panama's clock, so the panel no longer
 * offers it (the slot rule drops a slot that starts before now). An answer can
 * be older than its first time: such a chip shows "Ver horarios" instead.
 */
export function timePassed(t: NextTime, now: Date): boolean {
  const [y, mo, d] = t.date.split('-').map(Number)
  const [h, mi] = t.time.split(':').map(Number)
  return Date.UTC(y, mo - 1, d, h, mi) - PANAMA_OFFSET_MS < now.getTime()
}

export function timeChipLabel(t: NextTime, now: Date, locale: 'es' | 'en'): string {
  const when = clock(t.time)
  if (t.date === panamaDate(now)) return `${locale === 'es' ? 'Hoy' : 'Today'} ${when}`
  if (t.date === panamaDate(now, 1)) return `${locale === 'es' ? 'Mañana' : 'Tomorrow'} ${when}`
  const [y, mo, d] = t.date.split('-').map(Number)
  const weekday = WEEKDAYS[locale][new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]
  return `${weekday} ${d} · ${when}`
}

/** One online service at the spa, as the panel's promotion reads them (add-ons kept). */
export interface OnlineService {
  id: number
  /** Mindbody's product id: a promotion may name a service by it. */
  productId: number | null
  minutes: number
  /** In the spa's treatment list, as `getServices` filters it: the strip shows only these treatment cards. */
  offered: boolean
}

export interface NextTimesDeps {
  getStaff(locationId: number): Promise<{ Id: number; AppointmentTrn?: boolean }[]>
  getScheduleItems(p: { locationIds: number[]; staffIds: number[]; startDate: string; endDate: string }): Promise<ScheduleStaff[]>
  /** Every online service at the spa, in Mindbody's order. */
  getServices(locationId: number): Promise<OnlineService[]>
  /** Who can do every one of these treatments (called with one id at a time). */
  getQualifiedIds(locationId: number, serviceIds: number[]): Promise<number[]>
  now(): Date
}

export interface NextTimesInput {
  locationId: number
  treatments: { id: number; minutes: number }[]
  /** `serviceIds` as stored: Supabase has handed them back as strings. */
  promotions: { id: string; serviceIds: ReadonlyArray<number | string>; fallbackMinutes: number | null; validUntil: string }[]
}

export interface NextTimesAnswer {
  locationId: number
  at: string
  offered: number[] | null
  treatments: Record<string, NextTime | null>
  promotions: Record<string, NextTime | null>
}

// The panel's therapist route refuses more than this many treatments: all staff then (R6).
const MAX_QUALIFIED_IDS = 8

interface Card {
  answer: Record<string, NextTime | null>
  key: string
  /** null: no time is looked up for it. */
  minutes: number | null
  serviceIds: number[]
  until?: string
}

export async function computeNextTimes(deps: NextTimesDeps, input: NextTimesInput): Promise<NextTimesAnswer> {
  const { locationId } = input
  const now = deps.now()
  const answer: NextTimesAnswer = { locationId, at: now.toISOString(), offered: null, treatments: {}, promotions: {} }
  // No cards: nothing to look up, so Mindbody is not asked.
  if (input.treatments.length === 0 && input.promotions.length === 0) return answer

  // Staff and the spa's services don't depend on each other. Staff and schedule
  // errors propagate: the caller must not cache a failed read.
  const [allStaff, services] = await Promise.all([
    deps.getStaff(locationId),
    (async () => {
      try {
        return await deps.getServices(locationId)
      } catch {
        return null
      }
    })(),
  ])
  const staffIds = allStaff.filter((s) => s.Id > 0 && s.AppointmentTrn !== false).map((s) => s.Id)

  const offeredList = services ? services.filter((s) => s.offered) : null
  answer.offered = offeredList ? offeredList.map((s) => s.id) : null
  const offeredMinutes = new Map<number, number>()
  for (const o of offeredList ?? []) offeredMinutes.set(o.id, o.minutes)
  // A promotion's treatment as its panel finds it: by id, else by product id, add-ons included.
  const serviceMinutes = (id: number) =>
    (services?.find((s) => s.id === id) ?? services?.find((s) => s.productId === id))?.minutes

  const cards: Card[] = []
  // The strip hides a treatment the spa does not offer: no time is looked up for it.
  const shown = new Set(visibleCards(input.treatments, answer.offered).map((t) => t.id))
  for (const t of input.treatments) {
    const minutes = t.minutes > 0 ? t.minutes : (offeredMinutes.get(t.id) ?? null)
    cards.push({ answer: answer.treatments, key: String(t.id), minutes: shown.has(t.id) ? minutes : null, serviceIds: [t.id] })
  }
  for (const p of input.promotions) {
    const ids = p.serviceIds.map(Number)
    // The panel can't take a promotion without ids, or with one that is not an id.
    const usable = ids.length > 0 && ids.every((n) => Number.isSafeInteger(n) && n > 0)
    const lengths = ids.map(serviceMinutes)
    const summed = usable && lengths.every((m) => m !== undefined && m > 0)
      ? lengths.reduce<number>((a, m) => a + (m as number), 0)
      : null
    cards.push({
      answer: answer.promotions,
      key: p.id,
      minutes: usable ? (summed ?? p.fallbackMinutes) : null,
      serviceIds: ids,
      until: p.validUntil,
    })
  }

  const looksUp = (c: Card) => staffIds.length > 0 && c.minutes !== null && c.minutes > 0
  const filtered = (c: Card) => new Set(c.serviceIds).size <= MAX_QUALIFIED_IDS
  // Each treatment's qualified list once, shared by every card that has it.
  const askIds = [...new Set(cards.filter((c) => looksUp(c) && filtered(c)).flatMap((c) => c.serviceIds))]

  // The schedule and every qualified list at once (they don't depend on each other).
  const { start, end } = lookaheadDates(now)
  const [schedule, lists] = await Promise.all([
    staffIds.length > 0
      ? deps.getScheduleItems({ locationIds: [locationId], staffIds, startDate: start, endDate: end })
      : Promise.resolve([] as ScheduleStaff[]),
    Promise.all(
      askIds.map(async (id) => {
        try {
          return await deps.getQualifiedIds(locationId, [id])
        } catch {
          return null
        }
      })
    ),
  ])
  const qualifiedById = new Map(askIds.map((id, i) => [id, lists[i]]))

  /** Who can do all of a card's treatments; null (no filter) past 8 of them or when a list failed. */
  function qualifiedFor(c: Card): number[] | null {
    if (!filtered(c)) return null
    let out: number[] = []
    for (const [i, id] of [...new Set(c.serviceIds)].entries()) {
      const list = qualifiedById.get(id)
      if (!list) return null
      out = i === 0 ? list : out.filter((s) => list.includes(s))
    }
    return out
  }

  const items = staffIds.length > 0 ? freeItemsFromSchedule(schedule, { locationId, firstServiceId: 0, trackResources: false }).items : []
  for (const c of cards) {
    c.answer[c.key] = looksUp(c)
      ? firstFreeSlot(slotDaysFromItems(items, { durationMinutes: c.minutes as number, now }), qualifiedFor(c), c.until)
      : null
  }
  return answer
}
