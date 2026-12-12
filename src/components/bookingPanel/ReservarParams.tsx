'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { SignIn } from '@/components/signin/SignIn'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import { loadPromotionForPanel, treatmentById } from '@/lib/bookingPanel/entryOptions'
import { OFFER_CODE_STORAGE_KEY, PROMO_STORAGE_KEY, parseReservarParams, type ReservarOpen } from '@/lib/bookingPanel/reservarParams'
import {
  CHANGE_ON_WHATSAPP,
  MULTI_VISIT_LINE,
  PAID_LINE,
  REFUSED_LINE,
  checkAppointment,
  rescheduleChoice,
} from '@/lib/bookingPanel/reschedule'
import { addonSpaId, readRememberedSpa } from '@/lib/bookingPanel/spas'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { GIFT_CODE_STORAGE_KEY } from '@/lib/giftshop/giftCode'
import { PanelBody, PanelFrame, PanelHeading } from './PanelFrame'
import { couplesEligible } from '@/lib/bookingPanel/couplesStep'
import { loadCouplesTreatments, loadServices, markSignedIn } from './usePanelData'

// /reservar with the booking panel: what the address asks for.
//  - nothing     the panel on the treatment list, as every Reservar button
//  - ?serviceId=   the panel on that treatment
//  - ?promotionId= promotion mode
//  - ?couples=1  couples mode (with ?serviceId= as "Para ti" when eligible); decided
//                before opening: nothing eligible or a failed read opens the normal panel
//  - ?replace=     reschedule mode, only once GET /api/booking/appointment
//                  answers 200 (so the client is signed in). Before that, a
//                  frame like the panel's shows the sign-in, the refusals
//                  (with WhatsApp) or a failure to retry.
//  - ?promo= and ?gc= are kept in sessionStorage as today; ?oferta= (an email's
//    offer code) the same way, for checkout to check and send with the booking.

type Gate =
  | { at: 'sign-in'; appointmentId: number }
  | { at: 'checking' }
  | { at: 'paid' }
  | { at: 'multi-visit' }
  | { at: 'refused' }
  | { at: 'error'; appointmentId: number }
  | { at: 'promotion-failed' }

const store = (key: string, value: string | null) => {
  if (!value) return
  try {
    window.sessionStorage.setItem(key, value)
  } catch {
    // private mode / storage disabled: the code can still be typed or shown at the desk
  }
}

/** A spa list for the reschedule choice; null when it can't be read (nothing is guessed from it). */
const listOrNull = (locationId: number, type: 'main' | 'addons') => loadServices(locationId, type).catch(() => null)

/** The gate's WhatsApp button (a refusal, a failure): the visitor writes to change an appointment, not to book one. */
export function ChangeOnWhatsApp({ en, cta }: { en: boolean; cta: string }) {
  return (
    <WhatsAppBookingLink
      cta={cta}
      message={en ? 'Hi, I would like to change my appointment.' : 'Hola, quiero cambiar mi cita.'}
      label={en ? CHANGE_ON_WHATSAPP.en : CHANGE_ON_WHATSAPP.es}
    />
  )
}

export function ReservarParams({ locale }: { locale: string }) {
  const en = locale === 'en'
  const searchParams = useSearchParams()
  const key = searchParams.toString()
  const query = useMemo(() => parseReservarParams(new URLSearchParams(key)), [key])

  const [gate, setGate] = useState<Gate | null>(null)
  // The query whose panel (or gate) has been opened: until then a small "one moment" shows.
  const [doneKey, setDoneKey] = useState<string | null>(null)
  // Each start (and closing the gate) makes the runs before it stale.
  const run = useRef(0)
  const handled = useRef<string | null>(null)
  // Who signed in through the gate, given to the panel once it has opened (R9: "Reservando como").
  const signedInAs = useRef<{ clientId: number; name?: string } | null>(null)
  const isOpen = useBookingPanel((s) => s.isOpen)
  const headingId = useId()

  // The panel forgets who is signed in each time it opens (it may have changed
  // at checkout). This runs after that, in the same commit, so the name the
  // gate's sign-in gave stays known.
  useEffect(() => {
    if (!isOpen || !signedInAs.current) return
    const { clientId, name } = signedInAs.current
    signedInAs.current = null
    markSignedIn(clientId, name)
  }, [isOpen])

  /** Asks for the appointment, then opens reschedule mode or shows the gate. */
  const reschedule = async (appointmentId: number, mine: number) => {
    const current = () => mine === run.current
    const check = await checkAppointment(appointmentId)
    if (!current()) return
    if (check.kind !== 'open') {
      if (check.kind !== 'sign-in') signedInAs.current = null
      setGate(
        check.kind === 'sign-in' || check.kind === 'error'
          ? { at: check.kind, appointmentId }
          : { at: check.kind },
      )
      return
    }
    const spaId = check.booking.locationId
    const [main, addons] = await Promise.all([listOrNull(spaId, 'main'), listOrNull(spaId, 'addons')])
    if (!current()) return
    setGate(null)
    useBookingPanel.getState().open({
      reschedule: { appointmentId, choice: rescheduleChoice(check.booking, { main, addons }) },
      entry: 'reschedule',
    })
  }

  const start = async (open: NonNullable<ReservarOpen>, mine: number) => {
    const current = () => mine === run.current
    if (open.kind === 'service') {
      // Both spas serve the same treatments: the remembered spa's list, else Costa del Este's.
      const rows = await loadServices(addonSpaId(null, readRememberedSpa()), 'main').catch(() => [])
      if (!current()) return
      const treatment = treatmentById(rows, open.serviceId)
      // A treatment the list lacks: the panel opens on step 1 to choose one.
      useBookingPanel.getState().open({ ...(treatment ? { treatment } : {}), entry: 'reservar' })
      return
    }
    if (open.kind === 'couples') {
      const [rows, ids] = await Promise.all([
        loadServices(addonSpaId(null, readRememberedSpa()), 'main').catch(() => null),
        loadCouplesTreatments().catch(() => null),
      ])
      if (!current()) return
      const eligible = rows && ids ? couplesEligible(rows, ids) : []
      if (eligible.length === 0) {
        useBookingPanel.getState().open({ entry: 'reservar' })
        return
      }
      // A serviceId that is not eligible opens couples mode with no "Para ti" chosen.
      const treatment = treatmentById(eligible, open.serviceId ?? -1)
      useBookingPanel.getState().open({ couples: treatment ? { treatment } : {}, entry: 'reservar' })
      return
    }
    if (open.kind === 'promotion') {
      const promotion = await loadPromotionForPanel(open.promotionId, locale)
      if (!current()) return
      if (promotion) useBookingPanel.getState().open({ promotion, entry: 'promotion' })
      else setGate({ at: 'promotion-failed' })
      return
    }
    if (open.appointmentId === null) {
      await Promise.resolve() // never set state inside the effect's own turn
      if (current()) setGate({ at: 'refused' })
      return
    }
    await reschedule(open.appointmentId, mine)
  }

  // Leaving /reservar while a read is out: its answer opens nothing on the
  // next page. (StrictMode's practice unmount lands here too; the address is
  // then started again on the remount.)
  useEffect(() => {
    const runs = run
    const seen = handled
    return () => {
      runs.current++
      seen.current = null
    }
  }, [])

  useEffect(() => {
    // Once per address: StrictMode's second run and re-renders don't start again.
    if (handled.current === key) return
    handled.current = key
    store(PROMO_STORAGE_KEY, query.promoCode)
    store(GIFT_CODE_STORAGE_KEY, query.giftCode)
    store(OFFER_CODE_STORAGE_KEY, query.offerCode)
    // Nothing asked: the panel opens on the treatment list, as every Reservar does.
    if (!query.open) {
      useBookingPanel.getState().open({ entry: 'reservar' })
      return
    }
    const mine = ++run.current
    void start(query.open, mine).finally(() => {
      if (mine === run.current) setDoneKey(key)
    })
    // `start` reads only refs and stable setters; the address is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, query])

  // A new screen of the gate (checking, a refusal) takes focus to its heading;
  // SignIn moves focus through its own screens.
  const gateAt = gate?.at ?? null
  useEffect(() => {
    if (gateAt && gateAt !== 'sign-in') document.getElementById(headingId)?.focus({ preventScroll: true })
  }, [gateAt, headingId])

  const closeGate = () => {
    run.current++
    signedInAs.current = null
    setGate(null)
    setDoneKey(key)
  }

  const onSignedIn = (appointmentId: number) => (clientId: number, clientName?: string) => {
    signedInAs.current = { clientId, name: clientName }
    setGate({ at: 'checking' })
    void reschedule(appointmentId, ++run.current)
  }

  const retry = (appointmentId: number) => {
    setGate({ at: 'checking' })
    void reschedule(appointmentId, ++run.current)
  }

  const loading = query.open !== null && doneKey !== key && gate === null
  const refusalLine = gate?.at === 'paid' ? PAID_LINE : gate?.at === 'multi-visit' ? MULTI_VISIT_LINE : REFUSED_LINE

  return (
    <>
      {loading && (
        <p
          role="status"
          className="fixed inset-x-0 bottom-24 z-[60] mx-auto flex w-fit items-center gap-2 rounded-full bg-dark px-4 py-2 text-sm text-white shadow-lg lg:bottom-8"
        >
          <Loader2 className="h-4 w-4 animate-spin text-gold" aria-hidden />
          {query.open?.kind === 'reschedule'
            ? en ? 'Finding your appointment…' : 'Buscando tu cita…'
            : en ? 'Opening the booking…' : 'Abriendo la reserva…'}
        </p>
      )}

      {/* No "Paso N de 4": these frames come before the panel's steps. */}
      <PanelFrame open={gate !== null} locale={locale} onClose={closeGate}>
        {gate && (
          <PanelBody>
            {gate.at === 'promotion-failed' ? (
              <>
                <PanelHeading id={headingId} title={en ? 'Your promotion' : 'Tu promoción'} />
                <p className="mb-4 text-sm leading-snug text-dark">
                  {en
                    ? 'We couldn’t open this promotion for online booking. Book it with us on WhatsApp.'
                    : 'No pudimos abrir esta promoción para reservar en línea. Resérvala con nosotros por WhatsApp.'}
                </p>
                <WhatsAppBookingLink
                  cta="reservar_promotion_failed"
                  message={en ? 'Hi, I would like to book a promotion.' : 'Hola, quiero reservar una promoción.'}
                />
              </>
            ) : (
              <>
                <PanelHeading id={headingId} title={en ? 'Change your appointment' : 'Cambia tu cita'} />

                {gate.at === 'sign-in' && (
                  <SignIn
                    locale={locale}
                    subtitle={
                      en
                        ? 'We’ll send you a code on WhatsApp, then you choose the new time.'
                        : 'Te enviamos un código por WhatsApp y luego eliges el nuevo horario.'
                    }
                    onSignedIn={onSignedIn(gate.appointmentId)}
                  />
                )}

                {gate.at === 'checking' && (
                  <p role="status" className="flex items-center gap-2 py-3 text-sm text-warm-gray">
                    <Loader2 className="h-4 w-4 animate-spin text-gold" aria-hidden />
                    {en ? 'Finding your appointment…' : 'Buscando tu cita…'}
                  </p>
                )}

                {(gate.at === 'paid' || gate.at === 'multi-visit' || gate.at === 'refused') && (
                  <>
                    <p className="mb-4 text-base leading-snug text-dark">
                      {en ? refusalLine.en : refusalLine.es}
                    </p>
                    <ChangeOnWhatsApp en={en} cta="reschedule_refused" />
                  </>
                )}

                {gate.at === 'error' && (
                  <>
                    <p id={`${headingId}-error`} role="alert" className="text-sm text-red-700">
                      {en ? 'We couldn’t load your appointment.' : 'No pudimos cargar tu cita.'}
                    </p>
                    <button
                      type="button"
                      aria-describedby={`${headingId}-error`}
                      onClick={() => retry(gate.appointmentId)}
                      className="mb-4 min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
                    >
                      {en ? 'Try again' : 'Reintentar'}
                    </button>
                    <div>
                      <ChangeOnWhatsApp en={en} cta="reschedule_error" />
                    </div>
                  </>
                )}
              </>
            )}
          </PanelBody>
        )}
      </PanelFrame>
    </>
  )
}
