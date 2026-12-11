'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, Loader2 } from 'lucide-react'
import { LOCATION_NOTICE, useBookingPanel } from '@/lib/bookingPanel/store'
import {
  KNOWN_SPAS,
  addonSpaId,
  chooseSpa,
  fallbackOfferIds,
  readRememberedSpa,
  rememberSpa,
  spasOffering,
  type PanelSpa,
} from '@/lib/bookingPanel/spas'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { loadServices, useLastTherapists, useServiceLists, useSpas } from './usePanelData'

// Step 2, "¿En cuál spa?": the spas that offer the chosen treatments, with the
// homepage's addresses. The last spa picked comes marked; "TU ÚLTIMA VISITA"
// shows where a signed-in client has a past visit (last-therapist answer).

const SPA_IDS = KNOWN_SPAS.map((s) => s.id)

export function StepSpa({ locale }: { locale: string }) {
  const en = locale === 'en'
  const t = useTranslations('home.locations')
  const mode = useBookingPanel((s) => s.mode)
  const treatments = useBookingPanel((s) => s.treatments)
  const companion = useBookingPanel((s) => s.companion)
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const notice = useBookingPanel((s) => s.notice)
  const setLocation = useBookingPanel((s) => s.setLocation)
  const back = useBookingPanel((s) => s.back)
  const next = useBookingPanel((s) => s.next)

  const [remembered] = useState(readRememberedSpa)
  const spas = useSpas()
  // Both spas serve the same treatments today, so no spa's list is read just to
  // filter: a spa whose list is already here (step 1's) and lacks one is hidden.
  // Each services read costs two Mindbody calls; a spa's add-ons are read on tap.
  const mains = useServiceLists(SPA_IDS, 'main', false)
  const lastVisit = useLastTherapists(SPA_IDS)
  const [pendingId, setPendingId] = useState<number | null>(null)
  const latestTap = useRef<number | null>(null)

  const offeredBySpa: Record<number, number[] | undefined> = {}
  for (const id of SPA_IDS) {
    const r = mains[id]
    offeredBySpa[id] = r?.status === 'ok' ? r.value.map((x) => x.id) : undefined
  }
  // Couples mode: only the spas that offer both people's treatments (the companion's counted).
  const couples = mode === 'couples'
  const offerIds = treatments.map((x) => x.id)
  if (couples && companion) offerIds.push(companion.id)
  const filtered = mode === 'book' || couples
  const several = couples ? new Set(offerIds).size > 1 : treatments.length > 1
  const shown: PanelSpa[] = !spas ? [] : filtered ? spasOffering(spas, offerIds, offeredBySpa) : spas

  // The remembered spa comes marked, once its treatment list is known. Its
  // add-ons are the ones step 1 showed, so this first choice drops nothing.
  const preselect =
    remembered !== null && mains[remembered] !== undefined ? shown.find((s) => s.id === remembered) : undefined
  const preselectId = preselect?.id ?? null
  const preselectName = preselect?.name ?? ''
  useEffect(() => {
    if (locationId === null && preselectId !== null) setLocation({ id: preselectId, name: preselectName }, [])
  }, [locationId, preselectId, preselectName, setLocation])

  const choose = (spa: PanelSpa) => {
    latestTap.current = spa.id
    setPendingId(spa.id)
    loadServices(spa.id, 'addons')
      .then(
        (rows) => rows.map((r) => r.id),
        () => null,
      )
      .then((ids) => {
        if (latestTap.current !== spa.id) return // a later tap won
        const panel = useBookingPanel.getState()
        // If that spa's add-on list can't be read, keep the add-ons rather than drop them blind.
        const offeredIds = ids ?? fallbackOfferIds(panel)
        const sourceId = addonSpaId(panel.location?.id ?? null, remembered)
        const source = (spas ?? KNOWN_SPAS).find((s) => s.id === sourceId) ?? spa
        chooseSpa(panel, { id: spa.id, name: spa.name }, offeredIds, { id: source.id, name: source.name })
        rememberSpa(spa.id)
        setPendingId(null)
      })
  }

  const selectedId = pendingId ?? locationId
  const noticeText =
    notice === LOCATION_NOTICE && en ? 'We removed what this spa doesn’t offer.' : notice

  return (
    <>
      <PanelBody>
        <PanelHeading
          title={en ? 'Which spa?' : '¿En cuál spa?'}
          sub={
            filtered
              ? several
                ? en ? 'Only the spas that offer these treatments.' : 'Solo los spas que ofrecen estos tratamientos.'
                : en ? 'Only the spas that offer this treatment.' : 'Solo los spas que ofrecen este tratamiento.'
              : en ? 'Choose where you’d like your appointment.' : 'Elige dónde quieres tu cita.'
          }
        />

        {noticeText && (
          <p role="status" className="mb-3 rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">
            {noticeText}
          </p>
        )}

        {!spas && (
          <p className="flex items-center gap-2 py-3 text-sm text-warm-gray" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-gold" />
            {en ? 'Loading spas…' : 'Cargando spas…'}
          </p>
        )}

        {shown.map((spa) => {
          const on = selectedId === spa.id
          const pending = pendingId === spa.id
          return (
            <button
              key={spa.id}
              type="button"
              aria-pressed={on}
              onClick={() => choose(spa)}
              className={`relative mb-2 block min-h-[44px] w-full rounded-2xl p-4 pr-12 text-left transition-colors ${
                on ? 'border-[1.5px] border-gold-600 bg-gold-50' : 'border border-beige-300 bg-white hover:border-gold-600'
              }`}
            >
              <span className="block text-base font-bold text-dark">
                {spa.name}
                {lastVisit[spa.id] && (
                  <span className="ml-1.5 inline-block rounded-full bg-gold-100 px-2 py-0.5 align-[2px] text-[10px] font-bold tracking-[0.05em] text-gold-700">
                    {en ? 'YOUR LAST VISIT' : 'TU ÚLTIMA VISITA'}
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-sm text-warm-gray">{t(`${spa.messageKey}.address`)}</span>
              <span
                aria-hidden
                className={`absolute right-4 top-4 grid h-5 w-5 place-items-center rounded-full ${
                  on ? 'bg-gold-600 text-white' : 'border-[1.5px] border-beige-500'
                }`}
              >
                {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : on && <Check className="h-3 w-3" />}
              </span>
            </button>
          )
        })}
      </PanelBody>
      <PanelFooter
        locale={locale}
        onBack={back}
        onNext={next}
        nextDisabled={locationId === null || pendingId !== null}
      />
    </>
  )
}
