'use client'

import { useId, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { useBagStore, type BagSession } from '@/lib/bag/store'
import { addToBagAction, mergeIntoAppointment } from '@/lib/bookingPanel/appointmentConflict'
import { DAY_PARTS, recapLine, timeStepView } from '@/lib/bookingPanel/dateTimeStep'
import {
  MAX_WEEKS,
  dayChip,
  longDate,
  panamaToday,
  shortDate,
  timeLabel,
  weekContaining,
  weekDates,
} from '@/lib/bookingPanel/dates'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import type { DayPart } from '@/lib/bookingPanel/timeGroups'
import { fromBagSession, toBagSession } from '@/lib/bookingPanel/toBagSession'
import { panelTotals } from '@/lib/bookingPanel/treatmentStep'
import { usdWhole } from '@/lib/money'
import { AppointmentConflictDialog } from './AppointmentConflictDialog'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { retryAvailability, useAppointmentQuery, useAvailabilityWeek, useSignedIn } from './usePanelData'

// Step 4, "¿Qué día y a qué hora?": the recap, seven days from today (Panama)
// with "›" for the next seven, Mañana / Tarde / Noche with their counts, the
// times, and "Agregar a la bolsa". A day with no time for the chosen therapist
// is crossed out. In reschedule mode the button is "Cambiar mi cita" (Task 11).

const todayInPanama = () => panamaToday(new Date())
const firstWeek = () => weekContaining(todayInPanama(), useBookingPanel.getState().date)

const PART_LABEL: Record<DayPart, { es: string; en: string }> = {
  manana: { es: 'Mañana', en: 'Morning' },
  tarde: { es: 'Tarde', en: 'Afternoon' },
  noche: { es: 'Noche', en: 'Evening' },
}

/** The bag takes the appointment; the panel closes and the bag opens on it. */
function putInBag(session: BagSession) {
  const bag = useBagStore.getState()
  bag.setSession(session)
  useBookingPanel.getState().close()
  bag.openBag()
}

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
  const setDate = useBookingPanel((s) => s.setDate)
  const setTime = useBookingPanel((s) => s.setTime)
  const setStaffMode = useBookingPanel((s) => s.setStaffMode)

  const [today] = useState(todayInPanama)
  const [week, setWeek] = useState(firstWeek)
  const [part, setPart] = useState<DayPart | null>(null)
  const [conflict, setConflict] = useState<{ existing: BagSession; incoming: BagSession } | null>(null)
  const errorId = useId()

  const query = useAppointmentQuery()
  const dates = weekDates(today, week)
  const res = useAvailabilityWeek(query, dates[0], dates[6])
  const me = useSignedIn()

  const person = staffMode === 'mine' ? staff : null
  const loading = res === undefined
  const failed = res?.status === 'error'
  const view = timeStepView({
    dates,
    days: res?.status === 'ok' ? res.value : [],
    staffId: person?.id ?? null,
    date,
    time,
    part,
  })
  const { minutes, priceCents } = panelTotals(treatments, addons)

  // The arrows stay focusable at either end (aria-disabled), so focus is never dropped.
  const goWeek = (w: number) => {
    const to = Math.max(0, Math.min(MAX_WEEKS - 1, w))
    if (to === week) return
    setWeek(to)
    setPart(null)
  }

  const pickDay = (d: string) => {
    if (!view.open[d]) return
    setDate(d)
    setPart(null)
  }

  const pickTime = (t: string) => {
    if (!view.shownDate) return
    if (useBookingPanel.getState().date !== view.shownDate) setDate(view.shownDate)
    setTime(t)
  }

  const add = () => {
    if (mode === 'reschedule') return // "Cambiar mi cita" is wired in Task 11
    const s = useBookingPanel.getState()
    const choice = s.choice()
    if (!choice || !view.slot) return
    const incoming = toBagSession(choice, view.slot.availableStaffIds)
    const existing = useBagStore.getState().session
    if (existing && addToBagAction(existing, s.entry, new Date()) === 'ask') {
      setConflict({ existing, incoming })
      return
    }
    putInBag(incoming)
  }

  // "Añadir a esa cita": reopen at this step with the bag appointment's choice
  // plus the new treatments, on its spa and therapist. Its next "Agregar a la
  // bolsa" replaces the bag appointment (entry 'bag').
  const addToExisting = () => {
    if (!conflict) return
    const s = useBookingPanel.getState()
    const existing = fromBagSession(useBagStore.getState().session ?? conflict.existing).choice
    const merged = mergeIntoAppointment(existing, { treatments: s.treatments, addons: s.addons, promotion: s.promotion })
    setConflict(null)
    setWeek(0)
    setPart(null)
    s.open({ resume: { choice: merged }, entry: 'bag', allTreatments: s.catalog })
  }

  const replace = () => {
    if (!conflict) return
    const { incoming } = conflict
    setConflict(null)
    putInBag(incoming)
  }

  const dayLabel = (d: string) => {
    const name = longDate(d, locale)
    if (loading || failed || view.open[d]) return name
    if (person) return en ? `${name}, no times with ${person.name}` : `${name}, sin horarios con ${person.name}`
    return en ? `${name}, no times` : `${name}, sin horarios`
  }

  const nextLabel =
    mode === 'reschedule' ? (en ? 'Change my appointment' : 'Cambiar mi cita') : en ? 'Add to bag' : 'Agregar a la bolsa'

  return (
    <>
      <PanelBody>
        <PanelHeading title={en ? 'Which day and time?' : '¿Qué día y a qué hora?'} />

        {location && (
          <p className="mb-3 rounded-[10px] border border-beige-300 bg-cream px-3 py-2 text-sm leading-snug text-dark">
            {recapLine({ treatments, addons, staffName: person?.name ?? null, locationName: location.name }, locale)}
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
              const crossed = !loading && !failed && !open
              return (
                <li key={d}>
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-disabled={!open}
                    aria-label={dayLabel(d)}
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
              onClick={() => retryAvailability(query, dates[0], dates[6])}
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
                  {en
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
      </PanelBody>
      <PanelFooter
        locale={locale}
        summary={{
          left:
            view.shownDate && view.shownTime
              ? `${shortDate(view.shownDate, locale)} · ${timeLabel(view.shownTime, locale)}`
              : `${minutes} min`,
          right: `${usdWhole(priceCents)} + ITBMS`,
        }}
        onNext={add}
        nextLabel={nextLabel}
        nextDisabled={!view.slot}
      />
      {conflict && (
        <AppointmentConflictDialog
          locale={locale}
          session={conflict.existing}
          onAdd={addToExisting}
          onReplace={replace}
          onCancel={() => setConflict(null)}
        />
      )}
    </>
  )
}
