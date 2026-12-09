import type { BagSession } from '@/lib/bag/store'
import { shortDate, timeLabel } from './dates'
import type { PanelEntry } from './store'
import { appointmentIsPast } from './toBagSession'
import { displayName } from './treatmentStep'
import type { PanelChoice, PanelTreatment } from './types'

type Appointment = Omit<PanelChoice, 'date' | 'time'>

/**
 * "Añadir a esa cita": the bag appointment's choice plus the new treatments and
 * add-ons it does not have yet, on the bag appointment's spa and therapist. A
 * promotion stays the bag appointment's; one the bag appointment lacks comes
 * from the new choice, so promoted treatments keep their promotion.
 */
export function mergeIntoAppointment(
  existing: Appointment,
  incoming: { treatments: PanelTreatment[]; addons: PanelTreatment[]; promotion?: PanelChoice['promotion'] | null },
): Appointment {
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
 * "Agregar a la bolsa": straight in ('set'), or ask first ('ask') when the bag
 * already holds another appointment. The panel opened on the bag's own
 * appointment (Cambiar, Añadir a esa cita) replaces it, and so does a new
 * appointment over one whose time has passed.
 */
export function addToBagAction(bag: BagSession | null, entry: PanelEntry, now: Date): 'set' | 'ask' {
  if (!bag || entry === 'bag' || appointmentIsPast(bag, now)) return 'set'
  return 'ask'
}

/** The conflict dialog's question about the bag's appointment. */
export function conflictMessage(session: BagSession, locale: string): string {
  const en = locale === 'en'
  const main = session.services.filter((s) => !s.isAddon)
  const treatments = (main.length > 0 ? main : session.services).map((s) => displayName(s.name)).join(' + ')
  const date = session.startDateTime.slice(0, 10)
  const time = timeLabel(session.startDateTime.slice(11, 16), locale)
  if (en) {
    return `Your bag already has an appointment (${treatments}, ${shortDate(date, locale)} ${time}). Add this treatment to that appointment, or replace it?`
  }
  const day = shortDate(date, locale).toLowerCase()
  return `Tu bolsa ya tiene una cita (${treatments}, ${day} ${time}). ¿Añadir este tratamiento a esa cita o reemplazarla?`
}
