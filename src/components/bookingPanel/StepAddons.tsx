'use client'

import { useId, useState } from 'react'
import { Check, ChevronDown, Loader2, Plus } from 'lucide-react'
import { addonBlurb, addonGroups, offeredAddons, sharedCategory } from '@/lib/bookingPanel/addonMatch'
import { addonsStepMeta } from '@/lib/bookingPanel/funnelMeta'
import { toPanelTreatment, type ServiceRow } from '@/lib/bookingPanel/services'
import { addonSpaId, readRememberedSpa } from '@/lib/bookingPanel/spas'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { displayName, panelTotals } from '@/lib/bookingPanel/treatmentStep'
import { usdWhole } from '@/lib/money'
import { track } from '@/lib/track'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { retryServices, useServices } from './usePanelData'

// Step 2, "Complementos", for one person (spec 2026-12-10 section 6.1): the add-ons
// that suit the chosen treatment first, the rest behind "Ver más complementos".

export function StepAddons({ locale }: { locale: string }) {
  const en = locale === 'en'
  const treatments = useBookingPanel((s) => s.treatments)
  const addons = useBookingPanel((s) => s.addons)
  const promotion = useBookingPanel((s) => s.promotion)
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const toggleAddon = useBookingPanel((s) => s.toggleAddon)
  const next = useBookingPanel((s) => s.next)
  const back = useBookingPanel((s) => s.back)

  const [remembered] = useState(readRememberedSpa)
  const spaId = addonSpaId(locationId, remembered)
  const mainRes = useServices(spaId, 'main')
  const addonRes = useServices(spaId, 'addons')
  const main = mainRes?.status === 'ok' ? mainRes.value : []

  const category = sharedCategory(
    treatments.map((t) => t.id),
    main,
  )
  const rows = offeredAddons(addonRes?.status === 'ok' ? addonRes.value : [], addons, treatments)
  const { first, more } = addonGroups(rows, category)

  // The fold starts open when a chosen add-on sits in it, else closed.
  const [foldOpen, setFoldOpen] = useState(() => more.some((r) => addons.some((a) => a.id === r.id)))
  const foldId = useId()
  const errorId = useId()

  const { minutes, priceCents } = panelTotals(treatments, addons, promotion)

  const leave = () => {
    const s = useBookingPanel.getState()
    track('booking_step_addons', {
      locale,
      locationId: s.location?.id,
      meta: addonsStepMeta(s.addons, null),
    })
    next()
  }

  const row = (a: ServiceRow) => {
    const on = addons.some((x) => x.id === a.id)
    const blurb = addonBlurb(a.description)
    return (
      <button
        key={a.id}
        type="button"
        aria-pressed={on}
        onClick={() => toggleAddon(toPanelTreatment(a))}
        className={`mb-1.5 flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm text-dark transition-colors ${
          on ? 'border border-gold-600 bg-gold-50' : 'border border-beige-300 bg-white hover:border-gold-600'
        }`}
      >
        <span>
          {displayName(a.name)}
          <small className="block text-xs text-warm-gray">
            {a.durationMinutes > 0 ? `${a.durationMinutes} min · ` : ''}+{usdWhole(a.priceCents)}
          </small>
          {blurb && <small className="mt-0.5 line-clamp-2 block text-xs text-warm-gray">{blurb}</small>}
        </span>
        <span
          aria-hidden
          className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${
            on ? 'bg-gold-600 text-white' : 'border border-beige-500 text-warm-gray'
          }`}
        >
          {on ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        </span>
      </button>
    )
  }

  return (
    <>
      <PanelBody>
        <PanelHeading
          title={en ? 'Complete your visit' : 'Complementa tu cita'}
          sub={en ? 'Optional · add minutes to your treatment' : 'Opcional · suma minutos a tu tratamiento'}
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
        {first.length > 0 && (
          <>
            {more.length > 0 && (
              <p className="mb-2 text-[11px] uppercase tracking-[0.08em] text-warm-gray">
                {en ? 'Recommended for your treatment' : 'Recomendados para tu tratamiento'}
              </p>
            )}
            {first.map(row)}
          </>
        )}
        {more.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={foldOpen}
              aria-controls={foldId}
              onClick={() => setFoldOpen((o) => !o)}
              className="mb-1.5 mt-2 flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-sm font-bold text-gold-700"
            >
              <span>
                {en ? 'See more extras' : 'Ver más complementos'} ({more.length})
              </span>
              <ChevronDown
                aria-hidden
                className={`h-4 w-4 shrink-0 transition-transform ${foldOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {foldOpen && <div id={foldId}>{more.map(row)}</div>}
          </>
        )}
      </PanelBody>
      <PanelFooter
        locale={locale}
        summary={{ left: `${minutes} min`, right: `${usdWhole(priceCents)} + ITBMS` }}
        onBack={back}
        onNext={leave}
        nextLabel={
          addons.length === 0 ? (en ? 'Continue without extras' : 'Continuar sin complementos') : undefined
        }
      />
    </>
  )
}
