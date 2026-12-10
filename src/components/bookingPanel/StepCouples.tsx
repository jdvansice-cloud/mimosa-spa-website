'use client'

import { useEffect, useId, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import type { Seat } from '@/lib/booking/couples'
import { couplesEligible, couplesLengths, couplesTotals } from '@/lib/bookingPanel/couplesStep'
import { toPanelTreatment, type ServiceRow } from '@/lib/bookingPanel/services'
import { addonSpaId, readRememberedSpa } from '@/lib/bookingPanel/spas'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { displayName } from '@/lib/bookingPanel/treatmentStep'
import type { PanelTreatment } from '@/lib/bookingPanel/types'
import { usdWhole } from '@/lib/money'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { PartySwitch } from './PartySwitch'
import { retryCouplesTreatments, retryServices, useCouplesTreatments, useServices } from './usePanelData'

// Step 1 for two (spec 2026-12-09 couples §6.2): the session length first (60
// or 90 min, only those with a ticked treatment), then one treatment each from
// that length's ticked treatments; the companion's list opens with "El mismo
// que yo". No promotions, categories, add-ons or "add another treatment" here.
// The lists are the same spa's as step 1's (both spas serve the same treatments).

const NO_ROWS: ServiceRow[] = []

export function StepCouples({ locale }: { locale: string }) {
  const en = locale === 'en'
  const couplesMinutes = useBookingPanel((s) => s.couplesMinutes)
  const treatments = useBookingPanel((s) => s.treatments)
  const companion = useBookingPanel((s) => s.companion)
  const companionSame = useBookingPanel((s) => s.companionSame)
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const setCouplesMinutes = useBookingPanel((s) => s.setCouplesMinutes)
  const pickMine = useBookingPanel((s) => s.pickMine)
  const pickCompanion = useBookingPanel((s) => s.pickCompanion)
  const setParty = useBookingPanel((s) => s.setParty)
  const next = useBookingPanel((s) => s.next)

  const [remembered] = useState(readRememberedSpa)
  const spaId = addonSpaId(locationId, remembered)
  const mainRes = useServices(spaId, 'main')
  // Couples mode is only reached through the switch, the couples address or a
  // couples appointment from the bag: the ticked list is always needed here.
  const tickedRes = useCouplesTreatments(true)
  const loading = mainRes === undefined || tickedRes === undefined
  const failed = mainRes?.status === 'error' || tickedRes?.status === 'error'
  const eligible =
    mainRes?.status === 'ok' && tickedRes?.status === 'ok' ? couplesEligible(mainRes.value, tickedRes.value) : NO_ROWS
  const lengths = couplesLengths(eligible)
  const ready = !loading && !failed

  const mineId = useId()
  const companionId = useId()
  const errorId = useId()

  // A single length is shown already chosen.
  const onlyLength = lengths.length === 1 ? lengths[0] : null
  useEffect(() => {
    if (onlyLength !== null && couplesMinutes !== onlyLength) setCouplesMinutes(onlyLength)
  }, [onlyLength, couplesMinutes, setCouplesMinutes])

  // Nothing can be booked for two (nothing ticked, or not of 60/90 minutes):
  // the normal panel, as when the panel is opened without couples (§9).
  const nothingForTwo = ready && eligible.length === 0
  useEffect(() => {
    if (nothingForTwo) setParty('one', [])
  }, [nothingForTwo, setParty])

  const rows = couplesMinutes === null ? NO_ROWS : eligible.filter((r) => r.durationMinutes === couplesMinutes)
  // A choice counts only while its treatment is still offered at this length.
  const stillOffered = (t: PanelTreatment | null | undefined) => (t && rows.some((r) => r.id === t.id) ? t : null)
  const mine = stillOffered(treatments[0])
  const theirs = stillOffered(companion)
  const totals = couplesTotals(mine, theirs)

  const retry = () => {
    if (mainRes?.status === 'error') retryServices(spaId, 'main')
    if (tickedRes?.status === 'error') retryCouplesTreatments()
  }

  const optionClass = (on: boolean) =>
    `mb-1.5 flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm text-dark transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
      on ? 'border-[1.5px] border-gold-600 bg-gold-50 font-semibold' : 'border border-beige-300 bg-white enabled:hover:border-gold-600'
    }`
  const mark = (on: boolean) => (
    <span
      aria-hidden
      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${
        on ? 'bg-gold-600 text-white' : 'border-[1.5px] border-beige-500'
      }`}
    >
      {on && <Check className="h-3 w-3" />}
    </span>
  )
  const rowLabel = (r: PanelTreatment) => `${displayName(r.name)} · ${usdWhole(r.priceCents)}`
  /** One single-choice row of a seat's list. */
  const option = (seat: Seat, r: ServiceRow, on: boolean, pick: (t: PanelTreatment) => void) => (
    <li key={`${seat}-${r.id}`}>
      <button type="button" aria-pressed={on} onClick={() => !on && pick(toPanelTreatment(r))} className={optionClass(on)}>
        <span>{rowLabel(r)}</span>
        {mark(on)}
      </button>
    </li>
  )
  const listTitle = (id: string, text: string) => (
    <h3 id={id} className="mb-2 mt-5 text-[11px] font-normal uppercase tracking-[0.08em] text-warm-gray">
      {text}
    </h3>
  )
  const sameOn = companionSame && mine !== null

  return (
    <>
      <PanelBody>
        <PanelHeading
          title={en ? 'For two' : 'Para dos'}
          sub={en ? 'How long would you like your session to be?' : '¿Cuánto quieren que dure su sesión?'}
        />
        <PartySwitch locale={locale} eligible={eligible} />

        {loading && !failed && (
          <p className="flex items-center gap-2 py-3 text-sm text-warm-gray" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-gold" />
            {en ? 'Loading treatments…' : 'Cargando tratamientos…'}
          </p>
        )}
        {failed && (
          <div className="py-2">
            <p id={errorId} role="alert" className="text-sm text-red-700">
              {en ? 'We couldn’t load the treatments.' : 'No pudimos cargar los tratamientos.'}
            </p>
            <button
              type="button"
              onClick={retry}
              aria-describedby={errorId}
              className="min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
            >
              {en ? 'Try again' : 'Reintentar'}
            </button>
          </div>
        )}

        {ready && lengths.length > 0 && (
          <div
            role="group"
            aria-label={en ? 'How long would you like your session to be?' : '¿Cuánto quieren que dure su sesión?'}
            className="flex gap-2"
          >
            {lengths.map((m) => {
              const on = couplesMinutes === m
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={on}
                  onClick={() => !on && setCouplesMinutes(m)}
                  className={`min-h-[56px] flex-1 rounded-xl px-2 text-base text-dark transition-colors ${
                    on ? 'border-[1.5px] border-gold-600 bg-gold-50 font-bold' : 'border border-beige-300 bg-white hover:border-gold-600'
                  }`}
                >
                  {m} min
                </button>
              )
            })}
          </div>
        )}

        {ready && rows.length > 0 && (
          <>
            {listTitle(mineId, en ? 'For you' : 'Para ti')}
            <ul aria-labelledby={mineId}>{rows.map((r) => option('booker', r, mine?.id === r.id, pickMine))}</ul>

            {listTitle(companionId, en ? 'For your companion' : 'Para tu acompañante')}
            <ul aria-labelledby={companionId}>
              <li>
                <button
                  type="button"
                  aria-pressed={sameOn}
                  disabled={mine === null}
                  onClick={() => !sameOn && pickCompanion('same')}
                  className={optionClass(sameOn)}
                >
                  <span>
                    {en ? 'Same as mine' : 'El mismo que yo'}
                    {mine && <small className="block text-xs font-normal text-warm-gray">{rowLabel(mine)}</small>}
                  </span>
                  {mark(sameOn)}
                </button>
              </li>
              {rows.map((r) => option('companion', r, !companionSame && theirs?.id === r.id, pickCompanion))}
            </ul>
          </>
        )}
      </PanelBody>
      <PanelFooter
        locale={locale}
        summary={
          totals
            ? {
                left: en ? `${totals.minutes} min · for two` : `${totals.minutes} min · para dos`,
                right: `${usdWhole(totals.priceCents)} + ITBMS`,
              }
            : undefined
        }
        onNext={next}
        nextDisabled={totals === null}
      />
    </>
  )
}
