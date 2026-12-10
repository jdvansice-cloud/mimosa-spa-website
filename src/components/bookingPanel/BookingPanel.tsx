'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'
import { selectBackLocked, useBookingPanel, type PanelStep } from '@/lib/bookingPanel/store'
import { panelStepNumber } from '@/lib/bookingPanel/couplesStep'
import { track } from '@/lib/track'
import { PanelFrame } from './PanelFrame'
import { StepTreatment } from './StepTreatment'
import { StepCouples } from './StepCouples'
import { StepSpa } from './StepSpa'
import { StepTherapist } from './StepTherapist'
import { StepDateTime } from './StepDateTime'
import { forgetAvailability, forgetSignedIn } from './usePanelData'

// Every "Reservar" opens this panel (Task 11 wires the buttons). It renders
// nothing while closed; open it with useBookingPanel.getState().open({...}).

/** The funnel event the shell sends when a step is first shown in an opening. */
const STEP_EVENTS: Partial<Record<PanelStep, string>> = {
  1: 'booking_step_services',
  2: 'booking_step_location',
  4: 'booking_step_datetime',
}

export function BookingPanel({ locale }: { locale: string }) {
  const isOpen = useBookingPanel((s) => s.isOpen)
  const step = useBookingPanel((s) => s.step)
  const mode = useBookingPanel((s) => s.mode)
  const close = useBookingPanel((s) => s.close)
  const back = useBookingPanel((s) => s.back)
  // No "‹" while "Cambiar mi cita" is sent, nor on "Listo, cambiamos tu cita".
  const backLocked = useBookingPanel(selectBackLocked)

  // Reschedule changes day, time and therapist only: steps 1–2 are never shown.
  // Couples mode has no therapist step: a 3 there shows the day and time.
  const couples = mode === 'couples'
  const floor: PanelStep = mode === 'reschedule' ? 3 : 1
  const shown: PanelStep = step < floor ? floor : couples && step === 3 ? 4 : step
  const counter = panelStepNumber(mode, shown)

  // Development only: the store on window (`__bookingPanel`), to open the
  // panel in any state from the browser console while testing it.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') {
      ;(window as unknown as Record<string, unknown>).__bookingPanel = useBookingPanel
    }
  }, [])

  // Free times change while the page stays open, and the client may have
  // signed in at checkout since: each opening asks again for availability, who
  // is signed in and last time's therapist. A layout effect, so it runs before
  // the steps' reads (passive effects) start.
  useLayoutEffect(() => {
    if (!isOpen) return
    forgetAvailability()
    forgetSignedIn()
  }, [isOpen])

  // booking_start once per opening, then each step's event the first time it shows.
  // booking_step_staff is sent by step 3 itself, when the client leaves it.
  const sent = useRef(new Set<string>())
  useEffect(() => {
    if (!isOpen) return
    sent.current = new Set()
    const { entry, location, mode: openedAs } = useBookingPanel.getState()
    track('booking_start', {
      locale,
      locationId: location?.id,
      meta: { entry, ...(openedAs === 'couples' ? { mode: 'couples' } : {}) },
    })
  }, [isOpen, locale])
  useEffect(() => {
    const event = isOpen ? STEP_EVENTS[shown] : undefined
    if (!event || sent.current.has(event)) return
    sent.current.add(event)
    const { treatments, location, mode: now, companion } = useBookingPanel.getState()
    if (now === 'couples') {
      // Both people's treatments (the same one twice when they share it).
      const services = [treatments[0], companion].filter((t) => !!t).map((t) => t.name)
      track(event, {
        locale,
        locationId: location?.id,
        meta: { services, service_count: services.length, mode: 'couples' },
      })
      return
    }
    track(event, {
      locale,
      locationId: location?.id,
      meta: { services: treatments.map((t) => t.name).slice(0, 5), service_count: treatments.length },
    })
  }, [isOpen, shown, locale])

  return (
    <PanelFrame
      open={isOpen}
      locale={locale}
      step={counter.n}
      of={counter.of}
      onClose={close}
      onBack={shown > floor && !backLocked ? back : undefined}
    >
      {shown === 1 && (couples ? <StepCouples locale={locale} /> : <StepTreatment locale={locale} />)}
      {shown === 2 && <StepSpa locale={locale} />}
      {shown === 3 && !couples && <StepTherapist locale={locale} />}
      {shown === 4 && <StepDateTime locale={locale} />}
    </PanelFrame>
  )
}
