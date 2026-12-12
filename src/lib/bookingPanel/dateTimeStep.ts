import { dayHasTimes, dayPartOf, groupTimes, type DayPart } from './timeGroups'
import { appointmentTitle } from '@/lib/bag/appointmentPrice'
import { dayAllowed } from './dates'
import { displayName, panelTotals } from './treatmentStep'
import type { AvailabilityDay, AvailabilitySlot, PanelTreatment } from './types'

export const DAY_PARTS: readonly DayPart[] = ['manana', 'tarde', 'noche']

export interface TimeStepView {
  /** Each date of the page: true when it has a time (for the chosen therapist, if any) and the promotion allows the day. */
  open: Record<string, boolean>
  /** The day shown: the picked one when it is open, else the page's first open day. */
  shownDate: string | null
  groups: Record<DayPart, string[]>
  /** Mañana / Tarde / Noche shown: the picked one when it has times, else the picked time's, else the first with times. */
  part: DayPart | null
  /** The picked time, when it is still offered on the shown day. */
  shownTime: string | null
  /** That time's slot (its free therapists go to the bag). */
  slot: AvailabilitySlot | null
  /** The chosen therapist (or anyone) has at least one time on this page. */
  anyTimes: boolean
}

const EMPTY: Record<DayPart, string[]> = { manana: [], tarde: [], noche: [] }

/** R8: a slot the route lists with nobody free is never offered, even for the best time. */
const bookable = (d: AvailabilityDay): AvailabilityDay => ({
  ...d,
  slots: d.slots.filter((s) => s.availableStaffIds.length > 0),
})

/**
 * Availability doesn't know who can do a treatment. With the qualified list
 * for the appointment's treatments and add-ons, each slot keeps only those
 * therapists, and a slot (or day) left with nobody goes, as R8. So "El mejor
 * horario" never offers a time only an unqualified therapist has, the bag
 * records a qualified therapist, and a chosen person who isn't qualified has
 * no times. `null` (the list failed, or too many treatments to ask) keeps the
 * days as they are.
 */
export function qualifiedOnly(days: AvailabilityDay[], qualifiedIds: readonly number[] | null): AvailabilityDay[] {
  if (qualifiedIds === null) return days
  const ok = new Set(qualifiedIds)
  const out: AvailabilityDay[] = []
  for (const d of days) {
    const slots = d.slots
      .map((s) => ({ ...s, availableStaffIds: s.availableStaffIds.filter((id) => ok.has(id)) }))
      .filter((s) => s.availableStaffIds.length > 0)
    if (slots.length > 0) out.push({ ...d, slots })
  }
  return out
}

/**
 * What step 4 shows for one seven-day page, from the loaded days and what was
 * picked. `weekdays`: the promotion's days (getDay() numbers); a day outside
 * them is never open, so it is neither shown first nor kept when picked. Absent
 * or null: any day.
 */
export function timeStepView(input: {
  dates: string[]
  days: AvailabilityDay[]
  staffId: number | null
  date: string | null
  time: string | null
  part: DayPart | null
  weekdays?: readonly number[] | null
}): TimeStepView {
  const { dates, staffId, date, time } = input
  const byDate = new Map(input.days.map((d) => [d.date, bookable(d)]))
  const open: Record<string, boolean> = {}
  for (const d of dates) {
    const day = byDate.get(d)
    open[d] = !!day && dayAllowed(d, input.weekdays) && dayHasTimes(day, staffId)
  }
  const shownDate = date && open[date] ? date : (dates.find((d) => open[d]) ?? null)
  const day = shownDate ? byDate.get(shownDate) : undefined
  const groups = day ? groupTimes(day, staffId) : EMPTY
  const shownTime = time && date === shownDate && groups[dayPartOf(time)].includes(time) ? time : null
  const part =
    input.part && groups[input.part].length > 0
      ? input.part
      : shownTime
        ? dayPartOf(shownTime)
        : (DAY_PARTS.find((p) => groups[p].length > 0) ?? null)
  const slot = shownTime && day ? (day.slots.find((s) => s.time === shownTime) ?? null) : null
  return { open, shownDate, groups, part, shownTime, slot, anyTimes: shownDate !== null }
}

/**
 * A homepage chip's time is gone: the fresh times are in, and they no longer
 * offer it (on its day, or that day is closed). Only explains why no time is picked.
 * Never while the times are unknown (`timesUnknown`: loading, or the read failed),
 * nor while another week is shown (the asked day is not on the page).
 */
export function pickedTimeGone(
  view: TimeStepView,
  asked: { date: string; time: string } | null,
  timesUnknown: boolean,
): boolean {
  if (timesUnknown || !asked || !(asked.date in view.open)) return false
  if (view.open[asked.date] !== true) return true
  return view.shownDate === asked.date && !Object.values(view.groups).some((list) => list.includes(asked.time))
}

/** A treatment as the recap names it: "Mimosa Relax 60" (its length kept short), an add-on by its name. */
function recapName(t: PanelTreatment): string {
  const short = displayName(t.name)
  return !t.isAddon && short !== t.name && t.durationMinutes > 0 ? `${short} ${t.durationMinutes}` : short
}

/**
 * Step 4's recap: "Mimosa Relax 60 + Exfoliación · 80 min · con Ana · Costa del Este".
 * A promotion is named, then any extra treatment or add-on: "Day Spa para Mamá + Exfoliación · …".
 * For two (`couples`, the booker's treatment in `treatments`): both treatments, the length
 * once (side by side), and no therapist named:
 * "Mimosa Relax 60 + Piedras Calientes 60 · 60 min · para dos · Dos terapeutas del equipo · Costa del Este".
 */
export function recapLine(
  c: {
    treatments: PanelTreatment[]
    addons: PanelTreatment[]
    staffName: string | null
    locationName: string
    promotion?: { name: string; serviceIds: number[] } | null
    couples?: { companion: PanelTreatment; companionAddon?: PanelTreatment }
  },
  locale: string,
): string {
  const en = locale === 'en'
  if (c.couples) {
    const mineAddon = c.addons.slice(0, 1)
    const theirAddon = c.couples.companionAddon ? [c.couples.companionAddon] : []
    const names =
      mineAddon.length || theirAddon.length
        ? [[...c.treatments, ...mineAddon], [c.couples.companion, ...theirAddon]]
            .map((person) => person.map(recapName).join(' + '))
            .join(' · ')
        : [...c.treatments, c.couples.companion].map(recapName).join(' + ')
    const { minutes } = panelTotals(c.treatments, c.addons.slice(0, 1))
    const team = en ? 'Two therapists from our team' : 'Dos terapeutas del equipo'
    return [names, `${minutes} min`, en ? 'for two' : 'para dos', team, c.locationName].join(' · ')
  }
  const names = appointmentTitle([...c.treatments, ...c.addons], c.promotion, recapName)
  const { minutes } = panelTotals(c.treatments, c.addons)
  const who = c.staffName
    ? en ? `with ${c.staffName}` : `con ${c.staffName}`
    : en ? 'any therapist' : 'cualquier terapeuta'
  return [names, `${minutes} min`, who, c.locationName].join(' · ')
}
