'use client'

import { useId, useState } from 'react'
import { Check, ChevronDown, Loader2 } from 'lucide-react'
import type { Seat } from '@/lib/booking/couples'
import { addonBlurb, addonGroups, couplesExtraLengths, sharedCategory } from '@/lib/bookingPanel/addonMatch'
import { couplesAddonsReady, couplesTotals } from '@/lib/bookingPanel/couplesStep'
import { addonsStepMeta } from '@/lib/bookingPanel/funnelMeta'
import { toPanelTreatment, type ServiceRow } from '@/lib/bookingPanel/services'
import { addonSpaId, readRememberedSpa } from '@/lib/bookingPanel/spas'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { displayName } from '@/lib/bookingPanel/treatmentStep'
import type { PanelTreatment } from '@/lib/bookingPanel/types'
import { usdWhole } from '@/lib/money'
import { track } from '@/lib/track'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { retryServices, useServices } from './usePanelData'

// The add-on step for two (spec 2026-12-10 section 6.2): one added length for
// both ("Sin complemento", "+30 min", ...), then one add-on of that length each;
// the companion's list opens with "El mismo que yo". Style as StepCouples.

const NO_ROWS: ServiceRow[] = []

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

export function StepCouplesAddons({ locale }: { locale: string }) {
  const en = locale === 'en'
  const treatments = useBookingPanel((s) => s.treatments)
  const companion = useBookingPanel((s) => s.companion)
  const addons = useBookingPanel((s) => s.addons)
  const couplesExtra = useBookingPanel((s) => s.couplesExtra)
  const companionAddon = useBookingPanel((s) => s.companionAddon)
  const companionAddonSame = useBookingPanel((s) => s.companionAddonSame)
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const setCouplesExtra = useBookingPanel((s) => s.setCouplesExtra)
  const pickMineAddon = useBookingPanel((s) => s.pickMineAddon)
  const pickCompanionAddon = useBookingPanel((s) => s.pickCompanionAddon)
  const next = useBookingPanel((s) => s.next)
  const back = useBookingPanel((s) => s.back)

  const [remembered] = useState(readRememberedSpa)
  const spaId = addonSpaId(locationId, remembered)
  const mainRes = useServices(spaId, 'main')
  const addonRes = useServices(spaId, 'addons')
  const main = mainRes?.status === 'ok' ? mainRes.value : NO_ROWS
  const all = addonRes?.status === 'ok' ? addonRes.value : NO_ROWS
  const lengths = couplesExtraLengths(all)
  const rows = couplesExtra > 0 ? all.filter((r) => r.durationMinutes === couplesExtra) : NO_ROWS

  const mine = treatments[0] ?? null
  const mineAddon = addons[0] ?? null
  const mineGroups = addonGroups(rows, sharedCategory(mine ? [mine.id] : [], main))
  const theirGroups = addonGroups(rows, sharedCategory(companion ? [companion.id] : [], main))

  const mineId = useId()
  const companionId = useId()
  const errorId = useId()
  const sameOn = companionAddonSame && mineAddon !== null

  const totals = couplesTotals(mine, companion, { mine: mineAddon, companion: companionAddon })
  const ready = couplesAddonsReady(couplesExtra, mineAddon, companionAddon)

  const leave = () => {
    const s = useBookingPanel.getState()
    track('booking_step_addons', {
      locale,
      locationId: s.location?.id,
      meta: addonsStepMeta(s.addons, { companionAddon: s.companionAddon }),
    })
    next()
  }

  const tile = (key: string, on: boolean, label: string, pick: () => void) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={() => !on && pick()}
      className={`min-h-[56px] flex-1 rounded-xl px-2 text-base text-dark transition-colors ${
        on ? 'border-[1.5px] border-gold-600 bg-gold-50 font-bold' : 'border border-beige-300 bg-white hover:border-gold-600'
      }`}
    >
      {label}
    </button>
  )

  const option = (seat: Seat, r: ServiceRow, on: boolean, pick: (t: PanelTreatment) => void) => {
    const blurb = addonBlurb(r.description)
    return (
      <li key={`${seat}-${r.id}`}>
        <button type="button" aria-pressed={on} onClick={() => !on && pick(toPanelTreatment(r))} className={optionClass(on)}>
          <span>
            {displayName(r.name)}
            <small className="block text-xs font-normal text-warm-gray">
              {r.durationMinutes} min · +{usdWhole(r.priceCents)}
            </small>
            {blurb && <small className="mt-0.5 line-clamp-2 block text-xs font-normal text-warm-gray">{blurb}</small>}
          </span>
          {mark(on)}
        </button>
      </li>
    )
  }

  const listTitle = (id: string, text: string) => (
    <h3 id={id} className="mb-2 mt-5 text-[11px] font-normal uppercase tracking-[0.08em] text-warm-gray">
      {text}
    </h3>
  )

  return (
    <>
      <PanelBody>
        <PanelHeading
          title={en ? 'Extras for two' : 'Complementos para dos'}
          sub={en ? 'Would you like to add time?' : '¿Quieren sumar tiempo?'}
        />

        {addonRes === undefined && (
          <p className="flex items-center gap-2 py-3 text-sm text-warm-gray" role="status">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin text-gold" />
            {en ? 'Loading…' : 'Cargando…'}
          </p>
        )}
        {addonRes?.status === 'error' && (
          <div className="py-2">
            <p id={errorId} role="alert" className="text-sm text-red-700">
              {en ? 'We couldn’t load the extras.' : 'No pudimos cargar los complementos.'}
            </p>
            <button
              type="button"
              onClick={() => retryServices(spaId, 'addons')}
              aria-describedby={errorId}
              className="min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
            >
              {en ? 'Try again' : 'Reintentar'}
            </button>
          </div>
        )}

        <div role="group" aria-label={en ? 'Would you like to add time?' : '¿Quieren sumar tiempo?'} className="flex flex-wrap gap-2">
          {tile('none', couplesExtra === 0, en ? 'No extra' : 'Sin complemento', () => setCouplesExtra(0))}
          {lengths.map((m) => tile(String(m), couplesExtra === m, `+${m} min`, () => setCouplesExtra(m)))}
        </div>

        {couplesExtra > 0 && rows.length > 0 && (
          <>
            {listTitle(mineId, en ? 'For you' : 'Para ti')}
            <SeatList
              seat="booker"
              labelledBy={mineId}
              groups={mineGroups}
              en={en}
              isOn={(r) => mineAddon?.id === r.id}
              option={(r, on) => option('booker', r, on, pickMineAddon)}
            />

            {listTitle(companionId, en ? 'For your companion' : 'Para tu acompañante')}
            <SeatList
              seat="companion"
              labelledBy={companionId}
              groups={theirGroups}
              en={en}
              isOn={(r) => !companionAddonSame && companionAddon?.id === r.id}
              option={(r, on) => option('companion', r, on, pickCompanionAddon)}
              head={
                <li>
                  <button
                    type="button"
                    aria-pressed={sameOn}
                    disabled={mineAddon === null}
                    onClick={() => !sameOn && pickCompanionAddon('same')}
                    className={optionClass(sameOn)}
                  >
                    <span>
                      {en ? 'Same as mine' : 'El mismo que yo'}
                      {mineAddon ? ` · ${displayName(mineAddon.name)}` : ''}
                    </span>
                    {mark(sameOn)}
                  </button>
                </li>
              }
            />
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
        onBack={back}
        onNext={leave}
        nextDisabled={!ready}
      />
    </>
  )
}

/** One person's list: `head` row, the suited add-ons, then the rest behind "Ver más complementos (n)". */
function SeatList({
  seat,
  labelledBy,
  groups,
  en,
  isOn,
  option,
  head,
}: {
  seat: Seat
  labelledBy: string
  groups: { first: ServiceRow[]; more: ServiceRow[] }
  en: boolean
  isOn: (r: ServiceRow) => boolean
  option: (r: ServiceRow, on: boolean) => React.ReactNode
  head?: React.ReactNode
}) {
  // The fold starts open when this person's pick sits in it.
  const [foldOpen, setFoldOpen] = useState(() => groups.more.some(isOn))
  const foldId = useId()
  return (
    <>
      <ul aria-labelledby={labelledBy}>
        {head}
        {groups.first.map((r) => option(r, isOn(r)))}
      </ul>
      {groups.more.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={foldOpen}
            aria-controls={foldId}
            onClick={() => setFoldOpen((o) => !o)}
            className="mb-1.5 mt-1 flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-sm font-bold text-gold-700"
          >
            <span>
              {en ? 'See more extras' : 'Ver más complementos'} ({groups.more.length})
            </span>
            <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 transition-transform ${foldOpen ? 'rotate-180' : ''}`} />
          </button>
          {foldOpen && (
            <ul id={foldId} data-seat={seat}>
              {groups.more.map((r) => option(r, isOn(r)))}
            </ul>
          )}
        </>
      )}
    </>
  )
}
