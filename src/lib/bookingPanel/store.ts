import { create } from 'zustand'
import { isCouplesLength, type CouplesLength } from '../booking/couples'
import { lengthStem } from './lengths'
import { FEATURES } from '../nav'
import { stepAfter, stepBefore, type PanelStep } from './steps'
import type { PanelChoice, PanelStaff, PanelTreatment } from './types'

export type PanelMode = 'book' | 'promotion' | 'reschedule' | 'couples'
export type { PanelStep }
/** Where the panel was opened from; 'button' = a site-wide Reservar button (header, hero, sticky bar, homepage section). */
export type PanelEntry = 'menu' | 'promotion' | 'reservar' | 'reschedule' | 'bag' | 'home' | 'button'

export interface OpenOptions {
  treatment?: PanelTreatment
  /** Every bookable treatment, so the treatment step can offer other lengths. */
  allTreatments?: PanelTreatment[]
  promotion?: NonNullable<PanelChoice['promotion']> & { treatments: PanelTreatment[] }
  reschedule?: { appointmentId: number; choice: Omit<PanelChoice, 'date' | 'time'> }
  /** The /reservar?couples=1 entry: two people, side by side. A treatment of 60 or 90 minutes is picked for both. */
  couples?: { treatment?: PanelTreatment }
  /** Re-open a choice at the day and time step (bag "Cambiar", "Elige otra hora", add to an appointment). */
  resume?: { choice: Omit<PanelChoice, 'date' | 'time'>; date?: string; time?: string }
  /** Where the panel was opened from, for analytics. */
  entry?: PanelEntry
  /** A homepage shortcut ("facial", "masaje"): the treatment list opens on that category. */
  category?: string
}

export const LOCATION_NOTICE = 'Quitamos lo que no se ofrece en este spa.'

interface PanelState {
  isOpen: boolean
  mode: PanelMode
  step: PanelStep
  entry: PanelEntry
  /** The category the treatment list opens on (OpenOptions.category), else null. */
  category: string | null
  catalog: PanelTreatment[]
  location: PanelChoice['location'] | null
  treatments: PanelTreatment[]
  addons: PanelTreatment[]
  promotion: PanelChoice['promotion'] | null
  staffMode: 'mine' | 'best' | null
  staff: PanelStaff | null
  date: string | null
  time: string | null
  notice: string | null
  /** The time a homepage chip offered, until the visitor picks a date or time (or closes). */
  askedTime: { date: string; time: string } | null
  replaceAppointmentId: number | null
  /**
   * The appointment whose "Cambiar mi cita" is on the wire, or null. Not reset
   * by open(): a request already sent stays in flight whatever the panel shows,
   * so a closed and re-opened panel cannot send a second one meanwhile.
   */
  rescheduleSending: number | null
  /** This opening's change went through ("Listo, cambiamos tu cita"); nothing more to send. */
  rescheduled: boolean
  /** Couples mode: the session length both people share, or null until chosen. */
  couplesMinutes: CouplesLength | null
  /** Couples mode: the companion's treatment (the booker's is `treatments[0]`). */
  companion: PanelTreatment | null
  /** Couples mode: the companion has the same treatment as the booker. */
  companionSame: boolean
  /** Set once by open({ couples }); never reset, so the switch stays offered for the page's lifetime. */
  couplesUnlocked: boolean
  /** Couples mode: the add-on length both people share in minutes; 0 = "Sin complemento". The booker's add-on is `addons[0]`. */
  couplesExtra: number
  /** Couples mode: the companion's add-on. */
  companionAddon: PanelTreatment | null
  /** Couples mode: the companion has the same add-on as the booker ("El mismo que yo"). */
  companionAddonSame: boolean

  open(o: OpenOptions): void
  close(): void
  goTo(step: PanelStep): void
  next(): void
  back(): void
  /** The "Para mí / Para dos" switch; does nothing in promotion or reschedule mode. */
  setParty(party: 'one' | 'two', eligible: readonly PanelTreatment[]): void
  setCouplesMinutes(m: CouplesLength): void
  /** Couples mode: a pick is no longer offered for two. Back to the treatment step with that pick (and the time) cleared. */
  dropStaleCouples(stale: { mine: boolean; companion: boolean; addons: boolean }): void
  pickMine(t: PanelTreatment): void
  pickCompanion(t: PanelTreatment | 'same'): void
  /** Couples mode: the add-on length for both (0 = none). Clears both add-ons and the time. */
  setCouplesExtra(minutes: number): void
  /** Couples mode: the booker's add-on; the companion's follows while "same". */
  pickMineAddon(a: PanelTreatment): void
  pickCompanionAddon(a: PanelTreatment | 'same'): void
  setLength(t: PanelTreatment): void
  addTreatment(t: PanelTreatment): void
  /**
   * Take a treatment out of the appointment; never the last one. In promotion
   * mode only an extra one (added from the treatment step's list or with "Añadir a esa
   * cita"), never the promotion's own.
   */
  removeTreatment(id: number): void
  toggleAddon(a: PanelTreatment): void
  setLocation(l: PanelChoice['location'], offeredIds: number[]): void
  setStaffMode(m: 'mine' | 'best'): void
  setStaff(s: PanelStaff | null): void
  setDate(d: string): void
  setTime(t: string | null): void
  choice(): PanelChoice | null
  /**
   * Claim the one "Cambiar mi cita" send: the appointment to replace, or null
   * when there is none to send (not rescheduling, one already on the wire, or
   * already changed). The caller must end it with endReschedule.
   */
  beginReschedule(): number | null
  /** The send for `appointmentId` answered; `changed` when the new time is booked. */
  endReschedule(appointmentId: number, changed: boolean): void
}

const fresh = {
  mode: 'book' as PanelMode,
  step: 'treatment' as PanelStep,
  entry: 'menu' as PanelEntry,
  category: null as string | null,
  catalog: [] as PanelTreatment[],
  location: null as PanelChoice['location'] | null,
  treatments: [] as PanelTreatment[],
  addons: [] as PanelTreatment[],
  promotion: null as PanelChoice['promotion'] | null,
  staffMode: null as 'mine' | 'best' | null,
  staff: null as PanelStaff | null,
  date: null as string | null,
  time: null as string | null,
  notice: null as string | null,
  askedTime: null as { date: string; time: string } | null,
  replaceAppointmentId: null as number | null,
  rescheduled: false,
  couplesMinutes: null as CouplesLength | null,
  companion: null as PanelTreatment | null,
  companionSame: false,
  couplesExtra: 0,
  companionAddon: null as PanelTreatment | null,
  companionAddonSame: true,
}

/** What every couples pick that changes the treatments or the length also clears: the extra time and both add-ons. */
const noExtras = { couplesExtra: 0, companionAddon: null, companionAddonSame: true, addons: [] as PanelTreatment[] }

/** While a change is sent, or once it went through, the panel cannot step back to send another. */
const rescheduleLocked = (s: Pick<PanelState, 'mode' | 'rescheduleSending' | 'rescheduled'>) =>
  s.mode === 'reschedule' && (s.rescheduleSending !== null || s.rescheduled)

export const useBookingPanel = create<PanelState>()((set, get) => ({
  isOpen: false,
  rescheduleSending: null,
  couplesUnlocked: false,
  ...fresh,

  open: (o) => {
    const base = {
      ...fresh,
      isOpen: true,
      entry: o.entry ?? 'menu',
      category: o.category ?? null,
      catalog: o.allTreatments ?? [],
    }
    if (o.resume) {
      const c = o.resume.choice
      const mine = c.treatments[0]
      const companion = c.couples?.companion ?? null
      const companionAddon = c.couples?.companionAddon ?? null
      set({
        ...base,
        mode: companion ? 'couples' : c.promotion ? 'promotion' : 'book',
        step: 'time' as PanelStep,
        ...(companion
          ? {
              couplesUnlocked: true,
              companion,
              couplesMinutes: isCouplesLength(mine?.durationMinutes) ? mine.durationMinutes : null,
              companionSame: companion.id === mine?.id,
              companionAddon,
              couplesExtra: companionAddon ? companionAddon.durationMinutes : 0,
              companionAddonSame: !!companionAddon && companionAddon.id === c.addons[0]?.id,
            }
          : {}),
        location: c.location,
        treatments: c.treatments,
        addons: companion ? c.addons.slice(0, 1) : c.addons,
        promotion: c.promotion ?? null,
        staffMode: c.staff ? 'mine' : 'best',
        staff: c.staff,
        date: o.resume.date ?? null,
        time: o.resume.time ?? null,
        askedTime:
          o.entry === 'home' && o.resume.date && o.resume.time ? { date: o.resume.date, time: o.resume.time } : null,
      })
      return
    }
    if (o.couples) {
      const t = o.couples.treatment
      const ok = !!t && isCouplesLength(t.durationMinutes)
      set({
        ...base,
        mode: 'couples',
        couplesUnlocked: true,
        ...(ok ? { treatments: [t], companion: t, companionSame: true, couplesMinutes: t.durationMinutes as CouplesLength } : {}),
      })
      return
    }
    if (o.reschedule) {
      const c = o.reschedule.choice
      set({
        ...base,
        mode: 'reschedule',
        step: 'staff' as PanelStep,
        location: c.location,
        treatments: c.treatments,
        addons: c.addons,
        promotion: c.promotion ?? null,
        staffMode: c.staff ? 'mine' : 'best',
        staff: c.staff,
        replaceAppointmentId: o.reschedule.appointmentId,
      })
      return
    }
    if (o.promotion) {
      const { treatments, ...promotion } = o.promotion
      set({ ...base, mode: 'promotion', treatments, promotion })
      return
    }
    set({ ...base, treatments: o.treatment ? [o.treatment] : [] })
  },

  close: () => set({ isOpen: false, askedTime: null }),

  goTo: (step) => set({ step }),
  // The order lives in steps.ts (couples have no therapist step; the add-on step follows the switch).
  next: () => set((s) => ({ step: stepAfter(s.mode, s.step, FEATURES.addonsStep) })),
  back: () =>
    set((s) => {
      if (rescheduleLocked(s)) return {}
      return { step: stepBefore(s.mode, s.step, FEATURES.addonsStep) }
    }),

  setParty: (party, eligible) =>
    set((s) => {
      if (s.mode === 'promotion' || s.mode === 'reschedule') return {}
      if (party === (s.mode === 'couples' ? 'two' : 'one')) return {}
      const cleared = {
        treatments: [] as PanelTreatment[],
        promotion: null,
        staff: null,
        staffMode: null,
        date: null,
        time: null,
        notice: null,
        askedTime: null,
        couplesMinutes: null,
        companion: null,
        companionSame: false,
        ...noExtras,
      }
      if (party === 'one') return { ...cleared, mode: 'book' as PanelMode }
      const only = s.treatments.length === 1 && s.addons.length === 0 ? s.treatments[0] : null
      if (only && isCouplesLength(only.durationMinutes) && eligible.some((e) => e.id === only.id)) {
        return { ...cleared, mode: 'couples' as PanelMode, treatments: [only], couplesMinutes: only.durationMinutes }
      }
      return { ...cleared, mode: 'couples' as PanelMode }
    }),

  setCouplesMinutes: (m) =>
    set({ couplesMinutes: m, treatments: [], companion: null, companionSame: false, ...noExtras, date: null, time: null }),

  dropStaleCouples: (stale) =>
    set((s) => {
      if (s.mode !== 'couples') return {}
      if (!stale.mine && !stale.companion) {
        return { step: 'addons' as PanelStep, ...noExtras, date: null, time: null }
      }
      return {
        step: 'treatment' as PanelStep,
        treatments: stale.mine ? [] : s.treatments,
        companion: stale.companion ? null : s.companion,
        companionSame: stale.mine || stale.companion ? false : s.companionSame,
        ...noExtras,
        date: null,
        time: null,
      }
    }),

  pickMine: (t) =>
    set((s) => ({
      treatments: [t],
      ...(s.companionSame ? { companion: t } : {}),
      ...noExtras,
      date: null,
      time: null,
    })),

  pickCompanion: (t) =>
    set((s) =>
      t === 'same'
        ? { companionSame: true, companion: s.treatments[0] ?? null, ...noExtras, date: null, time: null }
        : { companionSame: false, companion: t, ...noExtras, date: null, time: null },
    ),

  setCouplesExtra: (minutes) => set({ ...noExtras, couplesExtra: minutes, date: null, time: null }),

  pickMineAddon: (a) =>
    set((s) => (s.mode !== 'couples' ? {} : { addons: [a], ...(s.companionAddonSame ? { companionAddon: a } : {}) })),

  pickCompanionAddon: (a) =>
    set((s) => {
      if (s.mode !== 'couples') return {}
      return a === 'same'
        ? { companionAddonSame: true, companionAddon: s.addons[0] ?? null }
        : { companionAddonSame: false, companionAddon: a }
    }),

  // In promotion mode only an extra treatment changes length; the promotion's own are fixed.
  setLength: (t) =>
    set((s) => {
      if (s.mode === 'couples') return {}
      if (s.mode === 'promotion' && !s.promotion) return {}
      const own = new Set(s.mode === 'promotion' ? (s.promotion?.serviceIds ?? []) : [])
      if (own.has(t.id)) return {}
      const stem = lengthStem(t.name)
      return {
        treatments: s.treatments.map((x) =>
          !x.isAddon && !own.has(x.id) && lengthStem(x.name) === stem ? t : x,
        ),
      }
    }),

  // Beside a promotion too: an extra treatment is priced on its own (appointmentPrice).
  addTreatment: (t) =>
    set((s) => {
      if (s.mode === 'couples') return {}
      if (s.treatments.some((x) => x.id === t.id)) return {}
      return { treatments: [...s.treatments, t] }
    }),

  removeTreatment: (id) =>
    set((s) => {
      if (s.mode === 'couples') return {}
      if (s.treatments.length <= 1) return {}
      if (s.mode === 'promotion' && (!s.promotion || s.promotion.serviceIds.includes(id))) return {}
      return { treatments: s.treatments.filter((x) => x.id !== id) }
    }),

  toggleAddon: (a) =>
    set((s) =>
      s.mode === 'couples'
        ? {}
        : {
            addons: s.addons.some((x) => x.id === a.id)
              ? s.addons.filter((x) => x.id !== a.id)
              : [...s.addons, a],
          },
    ),

  setLocation: (l, offeredIds) =>
    set((s) => {
      if (s.location?.id === l.id) return {}
      if (!s.location) return { location: l }
      if (s.mode === 'couples') {
        const missing = [s.addons[0], s.companionAddon].some((a) => !!a && !offeredIds.includes(a.id))
        return {
          location: l,
          ...(missing ? { ...noExtras } : {}),
          staff: null,
          staffMode: null,
          date: null,
          time: null,
          notice: missing ? LOCATION_NOTICE : null,
        }
      }
      const addons = s.addons.filter((a) => offeredIds.includes(a.id))
      return {
        location: l,
        addons,
        staff: null,
        staffMode: null,
        date: null,
        time: null,
        notice: addons.length < s.addons.length ? LOCATION_NOTICE : null,
      }
    }),

  setStaffMode: (m) => set((s) => (s.mode === 'couples' ? {} : { staffMode: m, staff: m === 'best' ? null : s.staff })),
  setStaff: (staff) => set((s) => (s.mode === 'couples' ? {} : { staff })),
  setDate: (date) => set({ date, time: null, askedTime: null }),
  setTime: (time) => set({ time, askedTime: null }),

  choice: () => {
    const s = get()
    if (s.mode === 'couples') {
      if (!s.location || !s.date || !s.time || s.treatments.length === 0 || !s.companion) return null
      const mineAddon = s.addons[0]
      if (s.couplesExtra > 0 && (!mineAddon || !s.companionAddon)) return null
      const withExtra = s.couplesExtra > 0 && !!mineAddon && !!s.companionAddon
      return {
        location: s.location,
        treatments: [s.treatments[0]],
        addons: withExtra ? [mineAddon] : [],
        staff: null,
        date: s.date,
        time: s.time,
        couples: withExtra ? { companion: s.companion, companionAddon: s.companionAddon! } : { companion: s.companion },
      }
    }
    if (!s.location || !s.date || !s.time || s.treatments.length === 0) return null
    return {
      location: s.location,
      treatments: s.treatments,
      addons: s.addons,
      staff: s.staffMode === 'mine' ? s.staff : null,
      date: s.date,
      time: s.time,
      ...(s.promotion ? { promotion: s.promotion } : {}),
    }
  },

  beginReschedule: () => {
    const s = get()
    if (s.mode !== 'reschedule' || s.rescheduled || s.rescheduleSending !== null || s.replaceAppointmentId === null) {
      return null
    }
    set({ rescheduleSending: s.replaceAppointmentId })
    return s.replaceAppointmentId
  },

  endReschedule: (appointmentId, changed) =>
    set((s) => {
      if (s.rescheduleSending !== appointmentId) return {}
      if (!changed) return { rescheduleSending: null }
      // The old appointment is replaced: nothing is left to send again, even
      // from a day and time step shown afresh. A panel opened since for something else is
      // left as it is.
      const same = s.mode === 'reschedule' && s.replaceAppointmentId === appointmentId
      return { rescheduleSending: null, ...(same ? { replaceAppointmentId: null, rescheduled: true } : {}) }
    }),
}))

/** BookingPanel's "‹": hidden while a change is sent and on its confirmation. */
export const selectBackLocked = (s: PanelState) => rescheduleLocked(s)
