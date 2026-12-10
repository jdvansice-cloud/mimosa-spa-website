import { sessionServices } from '@/lib/bag/appointmentPrice'
import type { BagSession } from '@/lib/bag/store'
import { shortDate, timeLabel } from './dates'
import type { PanelEntry } from './store'
import { appointmentIsPast } from './toBagSession'
import { displayName } from './treatmentStep'
import type { PanelChoice, PanelTreatment } from './types'

type Appointment = Omit<PanelChoice, 'date' | 'time'>
/** The panel's new treatments and add-ons (and promotion) to add to the bag appointment. */
type Incoming = { treatments: PanelTreatment[]; addons: PanelTreatment[]; promotion?: PanelChoice['promotion'] | null }

/**
 * "Añadir a esa cita": the bag appointment's choice plus the new treatments and
 * add-ons it does not have yet, on the bag appointment's spa and therapist. A
 * promotion stays the bag appointment's; one the bag appointment lacks comes
 * from the new choice, so promoted treatments keep their promotion.
 */
export function mergeIntoAppointment(existing: Appointment, incoming: Incoming): Appointment {
  const has = new Set([...existing.treatments, ...existing.addons].map((x) => x.id))
  const treatments = [...existing.treatments, ...incoming.treatments.filter((t) => !has.has(t.id))]
  const taken = new Set([...treatments, ...existing.addons].map((x) => x.id))
  const addons = [...existing.addons, ...incoming.addons.filter((a) => !taken.has(a.id))]
  const promotion = existing.promotion ?? incoming.promotion ?? undefined
  return {
    location: existing.location,
    staff: existing.staff,
    treatments,
    addons,
    ...(promotion ? { promotion } : {}),
  }
}

/**
 * "Añadir a esa cita" when the new treatments were picked at another spa than
 * the bag appointment's (R7): keep only what the bag's spa offers, by its
 * treatment list and its add-on list. A list that couldn't be read (null)
 * drops nothing of its kind rather than drop blind. A promotion goes when any
 * of its treatments is dropped. `dropped` says to show the R7 notice.
 */
export function offeredAtSpa(
  incoming: Incoming,
  offered: { main: readonly number[] | null; addons: readonly number[] | null },
): { treatments: PanelTreatment[]; addons: PanelTreatment[]; promotion: PanelChoice['promotion'] | null; dropped: boolean } {
  const keep = (list: readonly number[] | null) => (x: PanelTreatment) => list === null || list.includes(x.id)
  const treatments = incoming.treatments.filter(keep(offered.main))
  const addons = incoming.addons.filter(keep(offered.addons))
  const gone = new Set(
    [...incoming.treatments, ...incoming.addons]
      .filter((x) => !treatments.includes(x) && !addons.includes(x))
      .map((x) => x.id),
  )
  const promo = incoming.promotion ?? null
  const promotion = promo && promo.serviceIds.some((id) => gone.has(id)) ? null : promo
  return { treatments, addons, promotion, dropped: gone.size > 0 }
}

/**
 * "Agregar a la bolsa": straight in ('set'), or ask first ('ask') when the bag
 * already holds another appointment. The panel opened on the bag's own
 * appointment (Cambiar, Añadir a esa cita) replaces it, and so does a new
 * appointment over one whose time has passed.
 */
export function addToBagAction(bag: BagSession | null, entry: PanelEntry, now: Date): 'set' | 'ask' {
  if (!bag || entry === 'bag' || appointmentIsPast(bag, now)) return 'set'
  return 'ask'
}

/** "Añadir a esa cita" makes sense only between two single appointments. */
export function canAddToAppointment(existing: Pick<BagSession, 'couples'>, incoming: Pick<BagSession, 'couples'>): boolean {
  return !existing.couples && !incoming.couples
}

/** The conflict dialog's question about the bag's appointment. */
/** `canAdd` false (an appointment for two is involved): the question is only whether to replace it. */
export function conflictMessage(session: BagSession, locale: string, canAdd = true): string {
  const en = locale === 'en'
  const all = sessionServices(session)
  const main = all.filter((s) => !s.isAddon)
  const treatments = (main.length > 0 ? main : all).map((s) => displayName(s.name)).join(' + ')
  const date = session.startDateTime.slice(0, 10)
  const time = timeLabel(session.startDateTime.slice(11, 16), locale)
  if (en) {
    return `Your bag already has an appointment (${treatments}, ${shortDate(date, locale)} ${time}). ${canAdd ? 'Add this treatment to that appointment, or replace it?' : 'Do you want to replace it?'}`
  }
  const day = shortDate(date, locale).toLowerCase()
  return `Tu bolsa ya tiene una cita (${treatments}, ${day} ${time}). ${canAdd ? '¿Añadir este tratamiento a esa cita o reemplazarla?' : '¿Quieres reemplazarla?'}`
}
