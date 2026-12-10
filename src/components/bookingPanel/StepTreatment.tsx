'use client'

import { useId, useState } from 'react'
import { Check, Loader2, Plus } from 'lucide-react'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { plainText, toPanelTreatment, type ServiceRow } from '@/lib/bookingPanel/services'
import { addonSpaId, readRememberedSpa } from '@/lib/bookingPanel/spas'
import {
  addableTreatments,
  byCategory,
  displayName,
  lengthChoices,
  panelTotals,
  promotionTreatments,
} from '@/lib/bookingPanel/treatmentStep'
import { usdWhole } from '@/lib/money'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { retryServices, useServices } from './usePanelData'

// Step 1, "Tu tratamiento": the treatment's lengths, the spa's add-ons and
// "+ Añadir otro tratamiento", before the time, since they change how long the
// appointment is. Before a spa is chosen the lists are the remembered spa's
// (else Costa del Este's); both spas serve the same treatments, ids and prices.

export function StepTreatment({ locale }: { locale: string }) {
  const en = locale === 'en'
  const mode = useBookingPanel((s) => s.mode)
  const treatments = useBookingPanel((s) => s.treatments)
  const addons = useBookingPanel((s) => s.addons)
  const catalog = useBookingPanel((s) => s.catalog)
  const promotion = useBookingPanel((s) => s.promotion)
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const setLength = useBookingPanel((s) => s.setLength)
  const addTreatment = useBookingPanel((s) => s.addTreatment)
  const removeTreatment = useBookingPanel((s) => s.removeTreatment)
  const toggleAddon = useBookingPanel((s) => s.toggleAddon)
  const next = useBookingPanel((s) => s.next)

  const [remembered] = useState(readRememberedSpa)
  const spaId = addonSpaId(locationId, remembered)
  const mainRes = useServices(spaId, 'main')
  const addonRes = useServices(spaId, 'addons')
  const main = mainRes?.status === 'ok' ? mainRes.value : []
  const isPromotion = mode === 'promotion'

  const [adding, setAdding] = useState(treatments.length === 0)
  const listId = useId()
  const errorId = useId()

  const lengthsFrom = catalog.length > 0 ? catalog : main
  const descriptionOf = (id: number) => plainText(main.find((r) => r.id === id)?.description)

  // The spa's add-ons, plus any chosen one its list lacks, so it can still be taken off.
  const offered = addonRes?.status === 'ok' ? addonRes.value : []
  const addonRows: ServiceRow[] = [
    ...offered,
    ...addons
      .filter((a) => !offered.some((o) => o.id === a.id))
      .map((a) => ({ ...a, category: '', description: '' })),
  ].filter((a) => !treatments.some((t) => t.id === a.id))

  const { minutes, priceCents } = panelTotals(treatments, addons, promotion)
  // In promotion mode only its own treatments sit under it; extras are ordinary cards.
  const { included, extras } = isPromotion ? promotionTreatments(treatments, promotion) : { included: [], extras: treatments }

  /** A treatment's card: its lengths (not for an extra beside a promotion), price, and "Quitar". */
  const treatmentCard = (t: (typeof treatments)[number], withLengths: boolean) => {
    const lengths = withLengths ? lengthChoices(t, lengthsFrom) : []
    const description = descriptionOf(t.id)
    const name = displayName(t.name)
    return (
      <div key={t.id} className="mb-2 rounded-2xl border-[1.5px] border-gold-600 bg-gold-50 p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-bold text-dark">{name}</h3>
          {treatments.length > 1 && (
            <button
              type="button"
              onClick={() => removeTreatment(t.id)}
              aria-label={en ? `Remove ${name}` : `Quitar ${name}`}
              className="-my-2 -mr-2 min-h-[44px] shrink-0 px-2 text-xs font-bold text-gold-700 hover:underline"
            >
              {en ? 'Remove' : 'Quitar'}
            </button>
          )}
        </div>
        {description && <p className="mt-0.5 line-clamp-2 text-sm text-warm-gray">{description}</p>}
        {lengths.length > 1 ? (
          <div className="mt-3 flex gap-2" role="group" aria-label={en ? `Length of ${name}` : `Duración de ${name}`}>
            {lengths.map((l) => {
              const on = l.id === t.id
              return (
                <button
                  key={l.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => !on && setLength(toPanelTreatment(l))}
                  className={`min-h-[44px] flex-1 rounded-xl bg-white px-2 text-sm text-dark transition-colors ${
                    on ? 'border-[1.5px] border-gold-600 font-bold' : 'border border-beige-300 hover:border-gold-600'
                  }`}
                >
                  {l.durationMinutes} min · {usdWhole(l.priceCents)}
                </button>
              )
            })}
          </div>
        ) : (
          <p className="mt-2 text-sm text-dark">
            {t.durationMinutes} min · {usdWhole(t.priceCents)}
          </p>
        )}
      </div>
    )
  }
  const addable = addableTreatments(main, treatments)

  const add = (r: ServiceRow) => {
    addTreatment(toPanelTreatment(r))
    setAdding(false)
  }

  return (
    <>
      <PanelBody>
        <PanelHeading
          title={isPromotion ? (en ? 'Your promotion' : 'Tu promoción') : en ? 'Your treatment' : 'Tu tratamiento'}
          sub={
            treatments.length === 0
              ? en ? 'Choose a treatment.' : 'Elige un tratamiento.'
              : en ? 'You can add extras; we adjust the length.' : 'Puedes sumar complementos; ajustamos la duración.'
          }
        />

        {isPromotion ? (
          <div className="mb-2 rounded-2xl border-[1.5px] border-gold-600 bg-gold-50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-gold-700">
              {en ? 'Promotion' : 'Promoción'}
            </p>
            {/* One line with the promotion and its price; its treatments under it, without prices. */}
            <div className="mt-0.5 flex items-baseline justify-between gap-3">
              <h3 className="text-base font-bold text-dark">{promotion?.name}</h3>
              {promotion?.priceCents !== undefined && (
                <span className="shrink-0 text-base font-bold text-dark">{usdWhole(promotion.priceCents)}</span>
              )}
            </div>
            <ul className="mt-2 space-y-1 text-sm text-warm-gray">
              {(included.length > 0 ? included : treatments).map((t) => (
                <li key={t.id}>
                  {displayName(t.name)} · {t.durationMinutes} min
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {/* Beside a promotion, extras keep one length (the store changes no length in promotion mode). */}
        {isPromotion ? included.length > 0 && extras.map((t) => treatmentCard(t, false)) : extras.map((t) => treatmentCard(t, true))}

        {!isPromotion && (
          <div className="mt-1">
            {treatments.length > 0 && (
              <button
                type="button"
                onClick={() => setAdding((v) => !v)}
                aria-expanded={adding}
                aria-controls={listId}
                className="min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
              >
                + {en ? 'Add another treatment' : 'Añadir otro tratamiento'}
              </button>
            )}
            {adding && (
              <div id={listId} className="mt-1">
                {mainRes === undefined && (
                  <p className="flex items-center gap-2 py-3 text-sm text-warm-gray" role="status">
                    <Loader2 className="h-4 w-4 animate-spin text-gold" />
                    {en ? 'Loading treatments…' : 'Cargando tratamientos…'}
                  </p>
                )}
                {mainRes?.status === 'error' && (
                  <div className="py-2">
                    <p id={errorId} role="alert" className="text-sm text-red-700">
                      {en ? 'We couldn’t load the treatments.' : 'No pudimos cargar los tratamientos.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => retryServices(spaId, 'main')}
                      aria-describedby={errorId}
                      className="min-h-[44px] text-sm font-bold text-gold-700 hover:underline"
                    >
                      {en ? 'Try again' : 'Reintentar'}
                    </button>
                  </div>
                )}
                {byCategory(addable).map((g) => (
                  <div key={g.category || '-'} className="mb-2">
                    {g.category && (
                      <p className="mb-1.5 mt-3 text-[11px] uppercase tracking-[0.08em] text-warm-gray">{g.category}</p>
                    )}
                    {g.rows.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => add(r)}
                        className="mb-1.5 flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-beige-300 bg-white px-3 py-2 text-left text-sm text-dark transition-colors hover:border-gold-600"
                      >
                        <span>{displayName(r.name)}</span>
                        <span className="shrink-0 text-xs text-warm-gray">
                          {r.durationMinutes} min · {usdWhole(r.priceCents)}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {addonRows.length > 0 && (
          <>
            <p className="mb-2 mt-4 text-[11px] uppercase tracking-[0.08em] text-warm-gray">
              {en ? 'Complete your visit · optional' : 'Complementa tu cita · opcional'}
            </p>
            {addonRows.map((a) => {
              const on = addons.some((x) => x.id === a.id)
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
                    {a.name}
                    <small className="block text-xs text-warm-gray">
                      {a.durationMinutes > 0 ? `${a.durationMinutes} min · ` : ''}+{usdWhole(a.priceCents)}
                    </small>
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
            })}
          </>
        )}
      </PanelBody>
      <PanelFooter
        locale={locale}
        summary={
          treatments.length > 0 ? { left: `${minutes} min`, right: `${usdWhole(priceCents)} + ITBMS` } : undefined
        }
        onNext={next}
        nextDisabled={treatments.length === 0}
      />
    </>
  )
}
