'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { SignIn } from '@/components/signin/SignIn'
import { panamaToday, weekDates } from '@/lib/bookingPanel/dates'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import {
  initials,
  staffQueryIds,
  staffStepMeta,
  therapistsWithTimes,
  withSelected,
} from '@/lib/bookingPanel/therapistStep'
import type { PanelStaff } from '@/lib/bookingPanel/types'
import { track } from '@/lib/track'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import {
  markSignedIn,
  retryAvailability,
  retryTherapists,
  useAppointmentQuery,
  useAvailabilityWeek,
  useLastTherapists,
  useLoadedAvailability,
  useSignedIn,
  useTherapists,
} from './usePanelData'

// Step 3, "¿Cómo quieres tu cita?": "Con mi terapeuta" (the list: who can do
// these treatments at this spa and has a time in the loaded days) or "El
// mejor horario". A signed-in client's therapist from last time comes
// preselected; without a session, a line offers the sign-in right here (R9).

const todayInPanama = () => panamaToday(new Date())

const CARD = 'relative mb-2 block min-h-[44px] w-full rounded-2xl p-4 pr-12 text-left transition-colors'
const CARD_ON = 'border-[1.5px] border-gold-600 bg-gold-50'
const CARD_OFF = 'border border-beige-300 bg-white hover:border-gold-600'

function Tick({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`absolute right-4 top-4 grid h-5 w-5 place-items-center rounded-full ${
        on ? 'bg-gold-600 text-white' : 'border-[1.5px] border-beige-500'
      }`}
    >
      {on && <Check className="h-3 w-3" />}
    </span>
  )
}

function Avatar({ person }: { person: PanelStaff }) {
  if (person.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- Mindbody's photo host is not an optimised image domain
      <img src={person.imageUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
    )
  }
  return (
    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-beige text-xs font-bold text-warm-gray">
      {initials(person.name)}
    </span>
  )
}

export function StepTherapist({ locale }: { locale: string }) {
  const en = locale === 'en'
  const mode = useBookingPanel((s) => s.mode)
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const treatments = useBookingPanel((s) => s.treatments)
  const addons = useBookingPanel((s) => s.addons)
  const staffMode = useBookingPanel((s) => s.staffMode)
  const staff = useBookingPanel((s) => s.staff)
  const setStaffMode = useBookingPanel((s) => s.setStaffMode)
  const setStaff = useBookingPanel((s) => s.setStaff)
  const back = useBookingPanel((s) => s.back)
  const next = useBookingPanel((s) => s.next)

  const [today] = useState(todayInPanama)
  const [signingIn, setSigningIn] = useState(false)
  const mineRef = useRef<HTMLButtonElement>(null)
  const justSignedIn = useRef(false)
  const signInId = useId()
  const listErrorId = useId()

  const ids = staffQueryIds(treatments, addons)
  const qualifiedRes = useTherapists(locationId, ids)
  const appt = useAppointmentQuery()
  const query = appt.query
  const week = weekDates(today, 0)
  const weekRes = useAvailabilityWeek(query, week[0], week[6])
  const loaded = useLoadedAvailability(query)
  const last = useLastTherapists(locationId !== null ? [locationId] : [])[locationId ?? -1]
  const me = useSignedIn()

  const qualified = qualifiedRes?.status === 'ok' ? qualifiedRes.value : []
  const listReady = qualifiedRes?.status === 'ok' && weekRes?.status === 'ok'
  const inWindow = listReady ? therapistsWithTimes(qualified, loaded) : []
  const people = withSelected(inWindow, qualified, staffMode === 'mine' ? staff : null)
  // Last time's therapist counts only when the loaded availability lists them (spec §4).
  const lastOffered = last ? (inWindow.find((p) => p.id === last.staffId) ?? null) : null

  // Preselect last time's therapist once, unless a choice is already made.
  useEffect(() => {
    if (!lastOffered) return
    const s = useBookingPanel.getState()
    if (s.staffMode === null || (s.staffMode === 'mine' && s.staff === null)) {
      s.setStaffMode('mine')
      s.setStaff(lastOffered)
    }
  }, [lastOffered])

  // The sign-in box goes away once signed in: give focus to the first card.
  useEffect(() => {
    if (me && justSignedIn.current) {
      justSignedIn.current = false
      mineRef.current?.focus()
    }
  }, [me])

  // No booking_step_auth here: the funnel counts it after the day/time step,
  // and checkout sends it (controller ruling, fix round 1).
  const onSignedIn = (clientId: number, clientName?: string) => {
    justSignedIn.current = true
    markSignedIn(clientId, clientName)
    setSigningIn(false)
  }

  const leave = () => {
    const s = useBookingPanel.getState()
    if (s.staffMode === null) return
    track('booking_step_staff', {
      locale,
      locationId: s.location?.id,
      meta: staffStepMeta(s.staffMode, s.staffMode === 'mine' ? (s.staff?.id ?? null) : null, lastOffered?.id ?? null),
    })
    next()
  }

  const mine = staffMode === 'mine'
  const best = staffMode === 'best'
  const canGoOn = best || (mine && staff !== null)
  const listFailed = qualifiedRes?.status === 'error' || weekRes?.status === 'error' || appt.failed
  const listLoading = !listReady && !listFailed

  return (
    <>
      <PanelBody>
        <PanelHeading title={en ? 'How would you like your appointment?' : '¿Cómo quieres tu cita?'} />

        <button
          ref={mineRef}
          type="button"
          aria-pressed={mine}
          onClick={() => setStaffMode('mine')}
          className={`${CARD} ${mine ? CARD_ON : CARD_OFF}`}
        >
          <span className="block text-base font-bold text-dark">{en ? 'With my therapist' : 'Con mi terapeuta'}</span>
          <span className="mt-0.5 block text-sm text-warm-gray">
            {en ? 'You only see the times of the person you choose.' : 'Solo ves los horarios de quien elijas.'}
          </span>
          <Tick on={mine} />
        </button>

        {mine && (
          <div role="group" aria-label={en ? 'Therapists' : 'Terapeutas'} className="mb-2">
            {people.map((p) => {
              const on = staff?.id === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setStaff(p)}
                  className={`mb-1.5 flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-dark transition-colors ${
                    on ? 'border-[1.5px] border-gold-600 bg-gold-50' : 'border border-beige-300 bg-white hover:border-gold-600'
                  }`}
                >
                  <Avatar person={p} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{p.name}</span>
                    {last?.staffId === p.id && (
                      <small className="block text-[11px] font-bold tracking-[0.04em] text-gold-700">
                        {en ? 'YOUR THERAPIST LAST TIME' : 'TU TERAPEUTA DE LA ÚLTIMA VEZ'}
                      </small>
                    )}
                  </span>
                  {on && <Check aria-hidden className="h-4 w-4 shrink-0 text-gold-700" />}
                </button>
              )
            })}

            {listLoading && (
              <p className="flex items-center gap-2 py-2 text-sm text-warm-gray" role="status">
                <Loader2 className="h-4 w-4 animate-spin text-gold" />
                {en ? 'Loading therapists…' : 'Cargando terapeutas…'}
              </p>
            )}

            {listFailed && (
              <div className="py-1">
                <p id={listErrorId} role="alert" className="text-sm text-red-700">
                  {en ? 'We couldn’t load the therapists.' : 'No pudimos cargar la lista de terapeutas.'}
                </p>
                <button
                  type="button"
                  aria-describedby={listErrorId}
                  onClick={() => {
                    if (qualifiedRes?.status === 'error' && locationId !== null) retryTherapists(locationId, ids)
                    if (weekRes?.status === 'error') retryAvailability(query, week[0], week[6])
                    if (appt.failed) appt.retry()
                  }}
                  className="min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
                >
                  {en ? 'Try again' : 'Reintentar'}
                </button>
              </div>
            )}

            {listReady && people.length === 0 && (
              <p className="rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">
                {en
                  ? 'No therapist has free times for this appointment in the coming days. Choose “Best available time”.'
                  : 'No hay terapeutas con horarios libres para esta cita en los próximos días. Elige “El mejor horario”.'}
              </p>
            )}
          </div>
        )}

        <button
          type="button"
          aria-pressed={best}
          onClick={() => setStaffMode('best')}
          className={`${CARD} ${best ? CARD_ON : CARD_OFF}`}
        >
          <span className="block text-base font-bold text-dark">{en ? 'Best available time' : 'El mejor horario'}</span>
          <span className="mt-0.5 block text-sm text-warm-gray">
            {en
              ? 'You see every free time and we assign your therapist.'
              : 'Ves todos los horarios libres y te asignamos terapeuta.'}
          </span>
          <Tick on={best} />
        </button>

        {me === null && (
          <div className="mt-2 rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm leading-snug text-dark">
            {en ? 'Been here before? ' : '¿Ya nos visitaste? '}
            <button
              type="button"
              aria-expanded={signingIn}
              aria-controls={signInId}
              onClick={() => setSigningIn((v) => !v)}
              className="-my-3 inline-flex min-h-[44px] items-center font-bold text-gold-700 underline-offset-2 hover:underline"
            >
              {en ? 'Sign in with your WhatsApp' : 'Entra con tu WhatsApp'}
            </button>
            {en
              ? ' and we’ll show you your usual therapist. That way we won’t ask at checkout.'
              : ' y te mostramos a tu terapeuta de siempre. Así no te lo pedimos al pagar.'}
          </div>
        )}
        {me === null && signingIn && (
          <div id={signInId} className="mt-2 rounded-2xl border border-beige-300 bg-white p-4">
            <SignIn locale={locale} onSignedIn={onSignedIn} />
          </div>
        )}

        {/* Always in the page, so the name is announced when it arrives after signing in. */}
        <div role="status">
          {me?.name && (
            <p className="mt-3 text-sm text-warm-gray">
              {en ? `Booking as ${me.name}` : `Reservando como ${me.name}`}
            </p>
          )}
        </div>
      </PanelBody>
      <PanelFooter
        locale={locale}
        onBack={mode === 'reschedule' ? undefined : back}
        onNext={leave}
        nextDisabled={!canGoOn}
      />
    </>
  )
}
