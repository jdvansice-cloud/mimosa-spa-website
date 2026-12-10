import { appointmentTitle, sessionMinutes, sessionServices } from '@/lib/bag/appointmentPrice'
import type { BagSession } from '@/lib/bag/store'
import { appointmentView } from './appointmentView'
import type { OpenOptions } from './store'
import { appointmentIsPast, fromBagSession } from './toBagSession'

// The bag drawer's appointment line (spec section 3, the mockup's "Cita"):
// treatments, day and time, minutes, spa, the therapist asked for, with
// "Cambiar" and "Quitar"; a time that has passed says "Elige otra hora".

export interface BagLineView {
  /** "Mimosa Relax - 60 min + Parafina"; a promotion by its name: "Day Spa para Mamá + Parafina". */
  title: string
  /** "Jueves 10 de diciembre · 5:00 pm", as checkout's summary writes it. */
  when: string
  /** Null when a treatment's length isn't known (bags saved before the panel). */
  minutes: number | null
  spa: string
  /** Only a therapist the client asked for. */
  therapist: string | null
  past: boolean
  /** A couples appointment: two treatments, two therapists, length counted once. */
  couples: boolean
}

export function bagLineView(s: BagSession, locale: string, now: Date): BagLineView {
  const v = appointmentView(s, locale)
  return {
    title: appointmentTitle(
      sessionServices(s).map((x) => ({ id: x.sessionTypeId, name: x.name, isAddon: !!x.isAddon })),
      s.promotionId && s.promotionName ? { name: s.promotionName, serviceIds: s.promoServiceIds ?? [] } : null,
    ),
    when: v.when,
    minutes: sessionMinutes(s),
    spa: v.spa,
    therapist: v.therapist,
    past: appointmentIsPast(s, now),
    couples: !!s.couples,
  }
}

/**
 * "Cambiar" / "Elige otra hora": the panel at step 4 on the bag's appointment,
 * its day and time picked; a time that has passed is not picked again (its day
 * stays, as checkout's "Elige otra hora" does).
 */
export function bagResume(s: BagSession, now: Date): NonNullable<OpenOptions['resume']> {
  const { choice, date, time } = fromBagSession(s)
  return appointmentIsPast(s, now) ? { choice, date } : { choice, date, time }
}

/**
 * After "Agregar a la bolsa", the bag drawer opens on the appointment, except
 * on checkout (its "Elige otra hora"): the page itself shows the appointment.
 */
export function showBagAfterAdd(pathname: string | null): boolean {
  return !/^\/[a-z]{2}\/checkout(\/|$)/.test(pathname ?? '')
}
