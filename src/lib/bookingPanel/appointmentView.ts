import type { BagSession } from '@/lib/bag/store'
import { sessionServices } from '@/lib/bag/appointmentPrice'
import { longDate, timeLabel } from './dates'

export interface AppointmentView {
  /** Treatments, add-ons marked "+ ". */
  treatments: string[]
  /** "Jueves 10 de diciembre · 5:00 pm". */
  when: string
  spa: string
  /** Only a therapist the client asked for; "El mejor horario" records one without asking. */
  therapist: string | null
  /** A couples appointment: `treatments` is the booker's, then the companion's. */
  couples: boolean
}

/** An appointment as checkout and the confirmation pages show it. */
export function appointmentView(s: BagSession, locale: string): AppointmentView {
  const day = longDate(s.startDateTime.slice(0, 10), locale)
  return {
    treatments: sessionServices(s).map((x) => (x.isAddon ? `+ ${x.name}` : x.name)),
    when: `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${timeLabel(s.startDateTime.slice(11, 16), locale)}`,
    spa: s.locationName,
    therapist: s.staffRequested && s.staffName ? s.staffName : null,
    couples: !!s.couples,
  }
}
