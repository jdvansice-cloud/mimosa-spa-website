'use client'

import { useEffect, useRef } from 'react'
import { useBookingPanel, type PanelStep } from '@/lib/bookingPanel/store'
import { track } from '@/lib/track'
import { PanelBody, PanelFooter, PanelFrame, PanelHeading } from './PanelFrame'
import { StepTreatment } from './StepTreatment'
import { StepSpa } from './StepSpa'

// Every "Reservar" opens this panel (Task 11 wires the buttons). It renders
// nothing while closed; open it with useBookingPanel.getState().open({...}).

/** The funnel event the shell sends when a step is first shown in an opening. */
const STEP_EVENTS: Partial<Record<PanelStep, string>> = {
  1: 'booking_step_services',
  2: 'booking_step_location',
}

export function BookingPanel({ locale }: { locale: string }) {
  const isOpen = useBookingPanel((s) => s.isOpen)
  const step = useBookingPanel((s) => s.step)
  const mode = useBookingPanel((s) => s.mode)
  const close = useBookingPanel((s) => s.close)
  const back = useBookingPanel((s) => s.back)

  // Reschedule changes day, time and therapist only: steps 1–2 are never shown.
  const floor: PanelStep = mode === 'reschedule' ? 3 : 1
  const shown: PanelStep = step < floor ? floor : step

  // Development only: the store on window, to open the panel from the browser
  // console before the "Reservar" buttons are wired (Task 11).
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') {
      ;(window as unknown as Record<string, unknown>).__bookingPanel = useBookingPanel
    }
  }, [])

  // booking_start once per opening, then each step's event the first time it shows.
  const sent = useRef(new Set<string>())
  useEffect(() => {
    if (!isOpen) return
    sent.current = new Set()
    const { entry, location } = useBookingPanel.getState()
    track('booking_start', { locale, locationId: location?.id, meta: { entry } })
  }, [isOpen, locale])
  useEffect(() => {
    const event = isOpen ? STEP_EVENTS[shown] : undefined
    if (!event || sent.current.has(event)) return
    sent.current.add(event)
    const { treatments, location } = useBookingPanel.getState()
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
      step={shown}
      onClose={close}
      onBack={shown > floor ? back : undefined}
    >
      {shown === 1 && <StepTreatment locale={locale} />}
      {shown === 2 && <StepSpa locale={locale} />}
      {/* Task 9 replaces these two with <StepTherapist> and <StepDateTime>. */}
      {shown === 3 && <StepPending locale={locale} step={3} onBack={shown > floor ? back : undefined} />}
      {shown === 4 && <StepPending locale={locale} step={4} onBack={back} />}
    </PanelFrame>
  )
}

/** Placeholder for steps 3 and 4 until Task 9 builds them (the panel is behind FEATURES.bookingPanel). */
function StepPending({ locale, step, onBack }: { locale: string; step: 3 | 4; onBack?: () => void }) {
  const en = locale === 'en'
  const title =
    step === 3
      ? en ? 'How would you like your appointment?' : '¿Cómo quieres tu cita?'
      : en ? 'Which day and time?' : '¿Qué día y a qué hora?'
  return (
    <>
      <PanelBody>
        <PanelHeading title={title} />
      </PanelBody>
      <PanelFooter locale={locale} onBack={onBack} onNext={() => {}} nextDisabled />
    </>
  )
}
