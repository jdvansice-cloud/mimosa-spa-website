'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { SignIn } from '@/components/signin/SignIn'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import { useBagStore, type BagSession } from '@/lib/bag/store'
import {
  addToBagAction,
  canAddToAppointment,
  mergeIntoAppointment,
  offeredAtSpa,
} from '@/lib/bookingPanel/appointmentConflict'
import { appointmentView, type AppointmentView } from '@/lib/bookingPanel/appointmentView'
import { showBagAfterAdd } from '@/lib/bookingPanel/bagLine'
import { couplesStalePicks } from '@/lib/bookingPanel/couplesStale'
import { couplesAble, couplesDays, couplesTotals } from '@/lib/bookingPanel/couplesStep'
import { DAY_PARTS, pickedTimeGone, qualifiedOnly, recapLine, timeStepView } from '@/lib/bookingPanel/dateTimeStep'
import {
  MAX_WEEKS,
  dayAllowed,
  dayChip,
  longDate,
  onlyDaysLabel,
  panamaToday,
  shortDate,
  timeLabel,
  weekContaining,
  weekDates,
} from '@/lib/bookingPanel/dates'
import {
  CHANGE_FAILED_LINE,
  CHANGE_ON_WHATSAPP,
  addressAfterChange,
  rescheduleRequestBody,
  submitReschedule,
  type RescheduleOutcome,
} from '@/lib/bookingPanel/reschedule'
import { LOCATION_NOTICE, useBookingPanel } from '@/lib/bookingPanel/store'
import { STAFF_QUERY_MAX_IDS, staffQueryIds } from '@/lib/bookingPanel/therapistStep'
import type { DayPart } from '@/lib/bookingPanel/timeGroups'
import { fromBagSession, toBagSession } from '@/lib/bookingPanel/toBagSession'
import { panelTotals } from '@/lib/bookingPanel/treatmentStep'
import { usdWhole } from '@/lib/money'
import { track } from '@/lib/track'
import { AppointmentConflictDialog } from './AppointmentConflictDialog'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import {
  loadServices,
  markSignedIn,
  retryAvailability,
  retryTherapists,
  useAppointmentQuery,
  useAvailabilityWeek,
  useCouplesTreatments,
  useServiceLists,
  useSignedIn,
  useTherapists,
} from './usePanelData'

// Step 4, "¿Qué día y a qué hora?": the recap, seven days from today (Panama)
// with "›" for the next seven, Mañana / Tarde / Noche with their counts, the
// times, and "Agregar a la bolsa". A day with no time for the chosen therapist
// is crossed out. In reschedule mode the button is "Cambiar mi cita": it books
// the new time through the booking route with the old appointment to replace,
// and the confirmation shows here (no bag, no payment).
// Times are kept to therapists who can do every treatment and add-on (the
// qualified list), since availability itself doesn't know who can.
// Couples mode (spec 2026-12-09 couples §6.4): no therapist is chosen ("Dos
// terapeutas del equipo"); a time is offered only when two different free
// therapists can each do one person's treatment (couplesDays), and only once
// both people's therapists lists are in.
// A promotion offered on some days only (a link-only offer, Monday to
// Thursday) leaves the other days disabled, "Solo lunes, …", never shown first.

/** A spa list's ids, or null when it can't be read (then nothing of its kind is dropped). */
const offeredIds = (locationId: number, type: 'main' | 'addons') =>
  loadServices(locationId, type).then(
    (rows) => rows.map((r) => r.id),
    () => null,
  )

const todayInPanama = () => panamaToday(new Date())
const firstWeek = () => weekContaining(todayInPanama(), useBookingPanel.getState().date)

const PART_LABEL: Record<DayPart, { es: string; en: string }> = {
  manana: { es: 'Mañana', en: 'Morning' },
  tarde: { es: 'Tarde', en: 'Afternoon' },
  noche: { es: 'Noche', en: 'Evening' },
}

/** The bag takes the appointment; the panel closes and the bag opens on it (not over checkout). */
function putInBag(session: BagSession, openBag: boolean) {
  const bag = useBagStore.getState()
  bag.setSession(session)
  useBookingPanel.getState().close()
  if (openBag) bag.openBag()
}

/** "Cambiar mi cita": where the request stands. */
type Change =
  | { at: 'idle' }
  | { at: 'sending' }
  /** The session was gone: SignIn here, then the button again. */
  | { at: 'sign-in' }
  | { at: 'slot-lost'; message: string }
  | { at: 'refused'; message: string }
  | { at: 'error'; message: string }
  | { at: 'changed'; appointment: AppointmentView; oldCancelled: boolean }

export function StepDateTime({ locale }: { locale: string }) {
  const en = locale === 'en'
  const mode = useBookingPanel((s) => s.mode)
  const location = useBookingPanel((s) => s.location)
  const treatments = useBookingPanel((s) => s.treatments)
  const addons = useBookingPanel((s) => s.addons)
  const staffMode = useBookingPanel((s) => s.staffMode)
  const staff = useBookingPanel((s) => s.staff)
  const date = useBookingPanel((s) => s.date)
  const time = useBookingPanel((s) => s.time)
  const askedTime = useBookingPanel((s) => s.askedTime)
  const setDate = useBookingPanel((s) => s.setDate)
  const setTime = useBookingPanel((s) => s.setTime)
  const setStaffMode = useBookingPanel((s) => s.setStaffMode)
  const notice = useBookingPanel((s) => s.notice)
  const promotion = useBookingPanel((s) => s.promotion)
  const companion = useBookingPanel((s) => s.companion)
  const companionAddon = useBookingPanel((s) => s.companionAddon)
  const couples = mode === 'couples'
  // The promotion's days (getDay() numbers); null, any day.
  const weekdays = promotion?.weekdays?.length ? promotion.weekdays : null
  const onlyDays = weekdays ? onlyDaysLabel(weekdays, en) : null

  // A couples appointment from the bag whose treatment is no longer ticked for two (or no
  // longer 60/90 minutes): back to the couples screen, the stale pick cleared, instead of
  // times the reservation would refuse (spec 6.5). Waits while the lists load; a read that
  // failed moves nothing. Reads nothing outside couples mode.
  const dropStaleCouples = useBookingPanel((s) => s.dropStaleCouples)
  const staleMainRes = useServiceLists(couples && location ? [location.id] : [], 'main', couples)[location?.id ?? 0]
  const staleTickedRes = useCouplesTreatments(couples)
  const mineAddon = couples ? (addons[0] ?? null) : null
  const staleAddonsRes = useServiceLists(couples && location && (mineAddon || companionAddon) ? [location.id] : [], 'addons', couples)[location?.id ?? 0]
  const stale = couples
    ? couplesStalePicks({
        mine: treatments[0] ?? null,
        companion,
        mineAddon,
        companionAddon,
        main: staleMainRes,
        addons: staleAddonsRes,
        ticked: staleTickedRes,
      })
    : null
  const staleMine = stale?.mine ?? false
  const staleCompanion = stale?.companion ?? false
  const staleAddons = stale?.addons ?? false
  useEffect(() => {
    if (staleMine || staleCompanion || staleAddons) dropStaleCouples({ mine: staleMine, companion: staleCompanion, addons: staleAddons })
  }, [staleMine, staleCompanion, staleAddons, dropStaleCouples])

  const [today] = useState(todayInPanama)
  const [week, setWeek] = useState(firstWeek)
  const [part, setPart] = useState<DayPart | null>(null)
  const [conflict, setConflict] = useState<{ existing: BagSession; incoming: BagSession } | null>(null)
  const [merging, setMerging] = useState(false)
  // Bumped when the dialog is answered otherwise, so a slow "Añadir" read is dropped.
  const mergeRun = useRef(0)
  const errorId = useId()
  const changeLineId = useId()
  const pathname = usePathname()
  const router = useRouter()
  const [change, setChange] = useState<Change>({ at: 'idle' })
  // The one send in flight lives in the store (beginReschedule), so a step 4
  // shown afresh, or a closed and re-opened panel, cannot send a second one.
  const sendingNow = useBookingPanel((s) => s.rescheduleSending !== null)
  const changeLine = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLDivElement>(null)

  const appt = useAppointmentQuery()
  const query = appt.query
  const dates = weekDates(today, week)
  const res = useAvailabilityWeek(query, dates[0], dates[6])
  const me = useSignedIn()

  // Who can do every treatment and add-on here. Unknown (null) when the list
  // failed or there are too many ids to ask: then times are not filtered.
  const ids = staffQueryIds(treatments, addons)
  const qualifiedRes = useTherapists(location?.id ?? null, ids)
  const canAskStaff = ids.length > 0 && ids.length <= STAFF_QUERY_MAX_IDS
  const qualifiedIds: number[] | null | undefined =
    !canAskStaff || qualifiedRes?.status === 'error'
      ? null
      : qualifiedRes?.status === 'ok'
        ? qualifiedRes.value.map((p) => p.id)
        : undefined

  // Couples mode (treatments = [mine], no add-ons): `ids` is the booker's treatment
  // alone, so qualifiedRes says who can do it; companionRes says who can do the
  // companion's (the same cached read, so one request, when it is the same
  // treatment). In every other mode it asks nothing and `able` is null.
  const companionRes = useTherapists(couples ? (location?.id ?? null) : null, couples && companion ? [companion.id, ...(companionAddon ? [companionAddon.id] : [])] : [])
  const able = couples ? couplesAble(qualifiedRes, companionRes) : null

  // Couples: nobody is chosen, so no day or time is narrowed to a person.
  const person = !couples && staffMode === 'mine' ? staff : null
  const failed = res?.status === 'error' || appt.failed || able?.status === 'failed'
  const loading = !failed && (res === undefined || (able ? able.status === 'loading' : qualifiedIds === undefined))
  // For two: only the times with a pair, once both lists are in (never unfiltered).
  const days =
    res?.status !== 'ok'
      ? []
      : able
        ? able.status === 'ready'
          ? couplesDays(res.value, able.ableA, able.ableB)
          : []
        : qualifiedIds !== undefined
          ? qualifiedOnly(res.value, qualifiedIds)
          : []
  const view = timeStepView({
    dates,
    days,
    staffId: person?.id ?? null,
    date,
    time,
    part,
    weekdays,
  })
  // A homepage time on a day the promotion is not offered was never "just taken": the "Solo …" line says why.
  const timeGone = pickedTimeGone(view, askedTime, loading || failed) && (!askedTime || dayAllowed(askedTime.date, weekdays))
  // A kept therapist (bag "Cambiar", "Añadir a esa cita") may not do a treatment added since.
  const personUnqualified = !!person && !!qualifiedIds && !qualifiedIds.includes(person.id)
  // For two: the length once, the two prices added (as step 1's footer).
  const forTwo = couples ? couplesTotals(treatments[0] ?? null, companion, { mine: addons[0] ?? null, companion: companionAddon }) : null
  const { minutes, priceCents } = forTwo ?? panelTotals(treatments, addons, promotion)

  // The arrows stay focusable at either end (aria-disabled), so focus is never dropped.
  const goWeek = (w: number) => {
    const to = Math.max(0, Math.min(MAX_WEEKS - 1, w))
    if (to === week) return
    setWeek(to)
    setPart(null)
  }

  // A new pick answers "time taken" or a failed try; a refusal or a needed sign-in stays.
  const clearChangeLine = () => {
    if (change.at === 'slot-lost' || change.at === 'error') setChange({ at: 'idle' })
  }

  const pickDay = (d: string) => {
    if (!view.open[d]) return
    setDate(d)
    setPart(null)
    clearChangeLine()
  }

  const pickTime = (t: string) => {
    if (!view.shownDate) return
    if (useBookingPanel.getState().date !== view.shownDate) setDate(view.shownDate)
    setTime(t)
    clearChangeLine()
  }

  // "Cambiar mi cita": once at a time; the client comes from the session on the server.
  const changeAppointment = async () => {
    const s = useBookingPanel.getState()
    const choice = s.choice()
    const slot = view.slot
    if (!choice || !slot) return
    // Null when one is on the wire or the change went through (replaceAppointmentId is then null).
    const appointmentId = s.beginReschedule()
    if (appointmentId === null) return
    setChange({ at: 'sending' })
    let outcome: RescheduleOutcome = { kind: 'error', message: en ? CHANGE_FAILED_LINE.en : CHANGE_FAILED_LINE.es }
    try {
      outcome = await submitReschedule(rescheduleRequestBody(choice, slot.availableStaffIds, appointmentId), en)
    } catch {
      // Not expected (submitReschedule answers every failure): the failure line stands.
    } finally {
      // Always ended, so nothing thrown can leave the panel locked until a reload.
      useBookingPanel.getState().endReschedule(appointmentId, outcome.kind === 'changed')
    }
    switch (outcome.kind) {
      case 'changed': {
        // The old appointment is gone: a reload of ?replace= would only be refused.
        const address = addressAfterChange(pathname, window.location.search)
        if (address) router.replace(address, { scroll: false })
        track('booking_completed', {
          locale,
          locationId: choice.location.id,
          meta: { reschedule: true, services: choice.treatments.length + choice.addons.length },
        })
        setChange({
          at: 'changed',
          appointment: appointmentView(toBagSession(choice, slot.availableStaffIds), locale),
          oldCancelled: outcome.oldCancelled,
        })
        return
      }
      case 'sign-in':
        setChange({ at: 'sign-in' })
        return
      case 'slot-lost':
        // The taken time goes: the week is asked again and another time is picked.
        setTime(null)
        retryAvailability(query, dates[0], dates[6])
        setChange({ at: 'slot-lost', message: outcome.message })
        return
      case 'refused':
      case 'error':
        setChange({ at: outcome.kind, message: outcome.message })
        return
    }
  }

  // The line about "Cambiar mi cita" sits at the end of the step: bring it into
  // view. The confirmation's heading takes focus.
  useEffect(() => {
    if (change.at === 'idle' || change.at === 'sending') return
    if (change.at === 'changed') {
      doneRef.current?.querySelector<HTMLElement>('[data-panel-heading]')?.focus({ preventScroll: true })
      return
    }
    changeLine.current?.scrollIntoView?.({ block: 'nearest' })
  }, [change.at])

  const add = () => {
    if (mode === 'reschedule') {
      void changeAppointment()
      return
    }
    const s = useBookingPanel.getState()
    const choice = s.choice()
    if (!choice || !view.slot) return
    // For two no therapist is recorded: the booking route pairs them on fresh data.
    const incoming = toBagSession(choice, couples ? [] : view.slot.availableStaffIds)
    const existing = useBagStore.getState().session
    if (existing && addToBagAction(existing, s.entry, new Date()) === 'ask') {
      setConflict({ existing, incoming })
      return
    }
    putInBag(incoming, showBagAfterAdd(pathname))
  }

  // "Añadir a esa cita": reopen at this step with the bag appointment's choice
  // plus the new treatments, on its spa and therapist. New items picked at
  // another spa keep only what the bag's spa offers (R7, with its notice).
  // Step 4 then checks the kept therapist against the qualified list. Its next
  // "Agregar a la bolsa" replaces the bag appointment (entry 'bag').
  const addToExisting = async () => {
    if (!conflict || merging) return
    const run = ++mergeRun.current
    const s = useBookingPanel.getState()
    const existing = fromBagSession(useBagStore.getState().session ?? conflict.existing).choice
    let incoming = { treatments: s.treatments, addons: s.addons, promotion: s.promotion }
    let dropped = false
    if (s.location?.id !== existing.location.id) {
      setMerging(true)
      const spaId = existing.location.id
      const [main, extra] = await Promise.all([offeredIds(spaId, 'main'), offeredIds(spaId, 'addons')])
      setMerging(false)
      if (run !== mergeRun.current || !useBookingPanel.getState().isOpen) return // answered otherwise, or closed
      const offered = offeredAtSpa(incoming, { main, addons: extra })
      incoming = offered
      dropped = offered.dropped
    }
    const merged = mergeIntoAppointment(existing, incoming)
    setConflict(null)
    setWeek(0)
    setPart(null)
    s.open({ resume: { choice: merged }, entry: 'bag', allTreatments: s.catalog })
    if (dropped) useBookingPanel.setState({ notice: LOCATION_NOTICE })
  }

  const replace = () => {
    if (!conflict) return
    mergeRun.current++
    setMerging(false)
    const { incoming } = conflict
    setConflict(null)
    putInBag(incoming, showBagAfterAdd(pathname))
  }

  const cancelConflict = () => {
    mergeRun.current++
    setMerging(false)
    setConflict(null)
  }

  // "Reintentar": what failed is asked again. For two, a failed therapists list
  // asks both people's again (ids is the booker's treatment there).
  const retryTimes = () => {
    if (able?.status === 'failed' && location) {
      retryTherapists(location.id, ids)
      if (companion) retryTherapists(location.id, [companion.id])
      if (!appt.failed && res?.status !== 'error') return // only the lists failed
    }
    if (appt.failed) appt.retry()
    else retryAvailability(query, dates[0], dates[6])
  }

  const dayLabel = (d: string) => {
    const name = longDate(d, locale)
    if (onlyDays && !dayAllowed(d, weekdays)) return `${name}, ${onlyDays.charAt(0).toLowerCase()}${onlyDays.slice(1)}`
    if (loading || failed || view.open[d]) return name
    if (person) return en ? `${name}, no times with ${person.name}` : `${name}, sin horarios con ${person.name}`
    return en ? `${name}, no times` : `${name}, sin horarios`
  }

  const nextLabel =
    mode !== 'reschedule'
      ? en ? 'Add to bag' : 'Agregar a la bolsa'
      : change.at === 'sending' || sendingNow
        ? en ? 'Changing your appointment…' : 'Cambiando tu cita…'
        : en ? 'Change my appointment' : 'Cambiar mi cita'
  const changeBlocked = sendingNow || change.at === 'sending' || change.at === 'refused' || change.at === 'sign-in'
  const changeWarned = change.at === 'slot-lost' || change.at === 'error' || change.at === 'refused'

  if (change.at === 'changed') {
    const a = change.appointment
    return (
      <>
        <PanelBody>
          <div ref={doneRef}>
            <PanelHeading
              title={en ? 'Done, your appointment was changed' : 'Listo, cambiamos tu cita'}
              sub={en ? 'Your new appointment:' : 'Tu nueva cita:'}
            />
          </div>
          <div className="rounded-xl border border-beige-300 bg-cream px-3 py-2.5 text-sm text-dark">
            <p className="font-medium">{a.when}</p>
            <p className="mt-0.5 text-warm-gray">
              {a.spa}
              {a.therapist ? ` · ${en ? 'with' : 'con'} ${a.therapist}` : ''}
            </p>
            <ul className="mt-1.5 text-warm-gray">
              {a.treatments.map((t, i) => (
                <li key={`${i}-${t}`}>{t}</li>
              ))}
            </ul>
          </div>
          {!change.oldCancelled && (
            <div role="alert" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
              <p className="mb-2">
                {en
                  ? 'Your new appointment is booked, but we couldn’t cancel the old one. Message us on WhatsApp and we’ll cancel it.'
                  : 'Tu nueva cita quedó reservada, pero no pudimos cancelar la anterior. Escríbenos por WhatsApp y la cancelamos.'}
              </p>
              <WhatsAppBookingLink
                cta="reschedule_old_not_cancelled"
                message={
                  en
                    ? 'Hi, I changed my appointment and the old one is still booked.'
                    : 'Hola, cambié mi cita y la anterior sigue reservada.'
                }
                label={en ? CHANGE_ON_WHATSAPP.en : CHANGE_ON_WHATSAPP.es}
              />
            </div>
          )}
        </PanelBody>
        <PanelFooter locale={locale} onNext={() => useBookingPanel.getState().close()} nextLabel={en ? 'Done' : 'Listo'} />
      </>
    )
  }

  return (
    <>
      <PanelBody>
        <PanelHeading title={en ? 'Which day and time?' : '¿Qué día y a qué hora?'} />

        {notice && (
          <p role="status" className="mb-3 rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">
            {notice === LOCATION_NOTICE && en ? 'We removed what this spa doesn’t offer.' : notice}
          </p>
        )}

        {location && (
          <p className="mb-3 rounded-[10px] border border-beige-300 bg-cream px-3 py-2 text-sm leading-snug text-dark">
            {recapLine(
              {
                treatments,
                addons,
                staffName: person?.name ?? null,
                locationName: location.name,
                promotion,
                ...(couples && companion ? { couples: { companion, ...(companionAddon ? { companionAddon } : {}) } } : {}),
              },
              locale,
            )}
          </p>
        )}
        {me?.name && (
          <p className="-mt-1 mb-3 text-xs text-warm-gray">
            {en ? `Booking as ${me.name}` : `Reservando como ${me.name}`}
          </p>
        )}

        <div className="mb-3 flex items-stretch gap-1">
          <button
            type="button"
            onClick={() => goWeek(week - 1)}
            aria-disabled={week === 0}
            aria-label={en ? 'Previous 7 days' : '7 días anteriores'}
            className="grid min-h-[52px] w-7 shrink-0 place-items-center rounded-lg text-warm-gray hover:text-dark aria-disabled:cursor-not-allowed aria-disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <ul className="grid flex-1 grid-cols-7 gap-1">
            {dates.map((d) => {
              const chip = dayChip(d, locale)
              const open = view.open[d]
              const on = d === view.shownDate
              const allowed = dayAllowed(d, weekdays)
              const crossed = !allowed || (!loading && !failed && !open)
              return (
                <li key={d}>
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-disabled={!open}
                    aria-label={dayLabel(d)}
                    title={allowed ? undefined : (onlyDays ?? undefined)}
                    onClick={() => pickDay(d)}
                    className={`flex min-h-[52px] w-full flex-col items-center justify-center rounded-[10px] border text-[10px] leading-tight transition-colors ${
                      on
                        ? 'border-dark bg-dark text-gray-300'
                        : crossed
                          ? 'cursor-not-allowed border-beige-300 text-warm-gray line-through opacity-40'
                          : open
                            ? 'border-beige-300 text-warm-gray hover:border-gold-600'
                            : 'cursor-default border-beige-300 text-warm-gray'
                    }`}
                  >
                    <span aria-hidden>{chip.weekday}</span>
                    <b aria-hidden className={`text-[15px] ${on ? 'text-white' : 'text-dark'}`}>
                      {chip.day}
                    </b>
                  </button>
                </li>
              )
            })}
          </ul>
          <button
            type="button"
            onClick={() => goWeek(week + 1)}
            aria-disabled={week >= MAX_WEEKS - 1}
            aria-label={en ? 'Next 7 days' : 'Próximos 7 días'}
            className="grid min-h-[52px] w-7 shrink-0 place-items-center rounded-lg text-warm-gray hover:text-dark aria-disabled:cursor-not-allowed aria-disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {onlyDays && <p className="-mt-1 mb-3 text-xs text-warm-gray">{onlyDays}</p>}

        {loading && (
          <p className="flex items-center gap-2 py-3 text-sm text-warm-gray" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-gold" />
            {en ? 'Looking for times…' : 'Buscando horarios…'}
          </p>
        )}

        {failed && (
          <div className="py-2">
            <p id={errorId} role="alert" className="text-sm text-red-700">
              {en ? 'We couldn’t load the times.' : 'No pudimos cargar los horarios.'}
            </p>
            <button
              type="button"
              aria-describedby={errorId}
              onClick={retryTimes}
              className="min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
            >
              {en ? 'Try again' : 'Reintentar'}
            </button>
          </div>
        )}

        {!loading && !failed && !view.anyTimes && (
          <div className="rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">
            {person ? (
              <>
                <p>
                  {personUnqualified
                    ? en
                      ? `${person.name} doesn’t do all of these treatments.`
                      : `${person.name} no hace todos estos tratamientos.`
                    : en
                      ? `${person.name} has no free times these days.`
                      : `${person.name} no tiene horarios libres estos días.`}
                </p>
                <button
                  type="button"
                  onClick={() => setStaffMode('best')}
                  className="min-h-[44px] font-bold text-gold-700 hover:underline"
                >
                  {en ? 'See with any therapist' : 'Ver con cualquier terapeuta'}
                </button>
              </>
            ) : (
              <>
                <p>{en ? 'No free times these days.' : 'No hay horarios libres estos días.'}</p>
                {week < MAX_WEEKS - 1 && (
                  <button
                    type="button"
                    onClick={() => goWeek(week + 1)}
                    className="min-h-[44px] font-bold text-gold-700 hover:underline"
                  >
                    {en ? 'See the next 7 days' : 'Ver los próximos 7 días'}
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {timeGone && (
          <p role="status" className="mb-3 rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">
            {en ? 'That time was just taken. Pick another.' : 'Ese horario se acaba de ocupar. Elige otro.'}
          </p>
        )}

        {view.shownDate && (
          <>
            <div role="group" aria-label={en ? 'Part of the day' : 'Momento del día'} className="mb-3 grid grid-cols-3 gap-1.5">
              {DAY_PARTS.map((p) => {
                const n = view.groups[p].length
                const on = p === view.part
                const label = PART_LABEL[p][en ? 'en' : 'es']
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    disabled={n === 0}
                    onClick={() => setPart(p)}
                    aria-label={en ? `${label}, ${n} ${n === 1 ? 'time' : 'times'}` : `${label}, ${n} ${n === 1 ? 'horario' : 'horarios'}`}
                    className={`min-h-[44px] rounded-[10px] text-sm text-dark transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      on ? 'border-[1.5px] border-gold-600 bg-gold-50 font-bold' : 'border border-beige-300 bg-white hover:border-gold-600'
                    }`}
                  >
                    {label} <span className="font-bold text-gold-700">{n}</span>
                  </button>
                )
              })}
            </div>
            <div
              role="group"
              aria-label={en ? `Times, ${longDate(view.shownDate, locale)}` : `Horarios, ${longDate(view.shownDate, locale)}`}
              className="grid grid-cols-3 gap-1.5"
            >
              {view.part &&
                view.groups[view.part].map((t) => {
                  const on = t === view.shownTime
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={on}
                      onClick={() => pickTime(t)}
                      className={`min-h-[44px] rounded-[10px] text-sm text-dark transition-colors ${
                        on ? 'border border-gold bg-gold font-bold' : 'border border-beige-300 bg-white hover:border-gold-600'
                      }`}
                    >
                      {timeLabel(t, locale)}
                    </button>
                  )
                })}
            </div>
          </>
        )}

        {mode === 'reschedule' && (
          <div ref={changeLine} className="mt-4 empty:hidden">
            {change.at === 'sign-in' && (
              <div className="rounded-2xl border border-beige-300 bg-white p-4">
                <SignIn
                  locale={locale}
                  subtitle={
                    en
                      ? 'Your session ended. Confirm it’s you to change your appointment.'
                      : 'Tu sesión se cerró. Confirma que eres tú para cambiar tu cita.'
                  }
                  onSignedIn={(clientId, clientName) => {
                    markSignedIn(clientId, clientName)
                    setChange({ at: 'idle' })
                  }}
                />
              </div>
            )}
            {change.at === 'slot-lost' && (
              <p
                id={changeLineId}
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
              >
                {change.message}
              </p>
            )}
            {change.at === 'refused' && (
              <div className="rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">
                <p id={changeLineId} role="alert" className="mb-2">
                  {change.message}
                </p>
                <WhatsAppBookingLink
                  cta="reschedule_refused"
                  message={en ? 'Hi, I would like to change my appointment.' : 'Hola, quiero cambiar mi cita.'}
                  label={en ? CHANGE_ON_WHATSAPP.en : CHANGE_ON_WHATSAPP.es}
                />
              </div>
            )}
            {change.at === 'error' && (
              <p id={changeLineId} role="alert" className="text-sm text-red-700">
                {change.message}
              </p>
            )}
          </div>
        )}
      </PanelBody>
      <PanelFooter
        locale={locale}
        summary={{
          left:
            view.shownDate && view.shownTime
              ? `${shortDate(view.shownDate, locale)} · ${timeLabel(view.shownTime, locale)}`
              : forTwo
                ? en ? `${minutes} min · for two` : `${minutes} min · para dos`
                : `${minutes} min`,
          right: `${usdWhole(priceCents)} + ITBMS`,
        }}
        onNext={add}
        nextLabel={nextLabel}
        nextDisabled={!view.slot || (mode === 'reschedule' && changeBlocked)}
        nextDescribedBy={mode === 'reschedule' && changeWarned ? changeLineId : undefined}
      />
      {conflict && (
        <AppointmentConflictDialog
          locale={locale}
          session={conflict.existing}
          busy={merging}
          onAdd={canAddToAppointment(conflict.existing, conflict.incoming) ? addToExisting : undefined}
          onReplace={replace}
          onCancel={cancelConflict}
        />
      )}
    </>
  )
}
