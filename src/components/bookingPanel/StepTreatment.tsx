'use client'

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, Clock, Info, Loader2, Plus, Star, Tag } from 'lucide-react'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { offeredAddons } from '@/lib/bookingPanel/addonMatch'
import { matchCategory } from '@/lib/bookingPanel/entryCategory'
import { FEATURES } from '@/lib/nav'
import { couplesEligible } from '@/lib/bookingPanel/couplesStep'
import { loadPromotionForPanel } from '@/lib/bookingPanel/entryOptions'
import { promotionDescription, promotionName, type PanelPromotionRow } from '@/lib/bookingPanel/promotionList'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import { plainText, toPanelTreatment, type ServiceRow } from '@/lib/bookingPanel/services'
import { addonSpaId, readRememberedSpa } from '@/lib/bookingPanel/spas'
import {
  addableTreatments,
  byCategory,
  countLabel,
  displayName,
  includesLabel,
  kindLabel,
  lengthChoices,
  minutesLabel,
  panelTotals,
  promotionTreatments,
  recommendedRows,
  tileOffer,
  toggled,
  type SectionKind,
} from '@/lib/bookingPanel/treatmentStep'
import { usdWhole } from '@/lib/money'
import { PanelBody, PanelFooter, PanelHeading } from './PanelFrame'
import { PartySwitch, useCouplesWanted } from './PartySwitch'
import { TreatmentDetailsDialog } from './TreatmentDetailsDialog'
import { TreatmentTile } from './TreatmentTile'
import { retryServices, useCouplesTreatments, usePromotions, useRecommended, useServices } from './usePanelData'

// Step 1, "Tu tratamiento": the treatment's lengths, the list of the other
// treatments (always shown, by category) and the spa's add-ons, before the time,
// since they change how long the appointment is. Before a spa is chosen the lists are the remembered spa's
// (else Costa del Este's); both spas serve the same treatments, ids and prices.
// Before anything is chosen, the list opens with the active promotions (owner,
// Dec 9 2026): picking one turns the panel to that promotion. Then come the
// treatments starred as recommended and each category, as price tiles with the
// description behind an ⓘ, the way the old booking widget showed them (owner, Dec 9 2026).

// Step 1's promotions group in the open-categories list (no Mindbody category is named so).
const PROMOTIONS_GROUP = '\u0000promotions'
const RECOMMENDED_GROUP = '\u0000recommended'
const NO_ROWS: ServiceRow[] = []

type OpenDetails =
  | { kind: 'treatment'; row: ServiceRow; meta: string; description: string }
  | { kind: 'promotion'; promo: PanelPromotionRow }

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
  const entry = useBookingPanel((s) => s.entry)
  const openPanel = useBookingPanel((s) => s.open)
  const tPromo = useTranslations('promotions')

  const [remembered] = useState(readRememberedSpa)
  const spaId = addonSpaId(locationId, remembered)
  const mainRes = useServices(spaId, 'main')
  const addonRes = useServices(spaId, 'addons')
  const main = mainRes?.status === 'ok' ? mainRes.value : []
  const isPromotion = mode === 'promotion'
  // "Para mí / Para dos": the ticked treatments are asked only with the flag on or after
  // the couples address, and only in book mode (the switch shows nowhere else).
  const couplesWanted = useCouplesWanted() && mode === 'book'
  const couplesRes = useCouplesTreatments(couplesWanted)
  const forTwo = couplesWanted && couplesRes?.status === 'ok' ? couplesEligible(main, couplesRes.value) : NO_ROWS

  // The sections opened in the list. Before anything is chosen: the promotions and the
  // recommendations open, the categories closed (owner, Dec 9 2026) — or, opened from a
  // homepage shortcut ("Faciales"), only that category, once the list has loaded (until
  // then nothing, so nothing jumps). Under a chosen treatment ("Añade otro tratamiento"):
  // all closed, so its extras stay near. `first` stays null until a section is tapped.
  const phase = treatments.length === 0 ? 'first' : 'more'
  const entryCategory = useBookingPanel((s) => s.category)
  const entryMatch =
    entryCategory && mainRes?.status === 'ok'
      ? matchCategory(byCategory(addableTreatments(main, treatments)).map((g) => g.category).filter(Boolean), entryCategory)
      : null
  const firstOpen = !entryCategory
    ? [PROMOTIONS_GROUP, RECOMMENDED_GROUP]
    : mainRes === undefined
      ? []
      : entryMatch
        ? [entryMatch]
        : [PROMOTIONS_GROUP, RECOMMENDED_GROUP]
  const [openSections, setOpenSections] = useState<{ first: string[] | null; more: string[] }>({ first: null, more: [] })
  const opened = (p: typeof phase) => (p === 'first' ? (openSections.first ?? firstOpen) : openSections.more)
  const isOpen = (key: string) => opened(phase).includes(key)
  const toggleSection = (key: string) => {
    const now = opened(phase)
    setOpenSections((s) => ({ ...s, [phase]: toggled(now, key) }))
  }
  // The promotions whose "Ver N tratamientos incluidos" is open, and what an ⓘ opened.
  const [openIncludes, setOpenIncludes] = useState<string[]>([])
  const [details, setDetails] = useState<OpenDetails | null>(null)
  const listId = useId()
  const errorId = useId()

  const lengthsFrom = catalog.length > 0 ? catalog : main
  const descriptionOf = (id: number) => plainText(main.find((r) => r.id === id)?.description)

  // The spa's add-ons, plus any chosen one its list lacks, so it can still be taken off.
  const offered = addonRes?.status === 'ok' ? addonRes.value : []
  const addonRows: ServiceRow[] = offeredAddons(offered, addons, treatments)

  const { minutes, priceCents } = panelTotals(treatments, addons, promotion)
  // In promotion mode only its own treatments sit under it; extras are ordinary cards.
  const { included, extras } = isPromotion ? promotionTreatments(treatments, promotion) : { included: [], extras: treatments }

  /** A treatment's card: its lengths, price, and "Quitar". */
  const treatmentCard = (t: (typeof treatments)[number]) => {
    const lengths = lengthChoices(t, lengthsFrom)
    const description = descriptionOf(t.id)
    const name = displayName(t.name)
    return (
      <div key={t.id} data-chosen-id={t.id} className="mb-2 rounded-2xl border-[1.5px] border-gold-600 bg-gold-50 p-4">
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
  // The treatments starred as recommended; rescheduling lists nothing, so it asks for none.
  const recRes = useRecommended(mode !== 'reschedule')
  const recommended = recRes?.status === 'ok' ? recommendedRows(main, recRes.value, treatments) : []

  // A promotion is a booking of its own: offered only while nothing is chosen.
  const offerPromotions = mode === 'book' && treatments.length === 0
  const promoRes = usePromotions(offerPromotions)
  const promos = offerPromotions && promoRes?.status === 'ok' ? promoRes.value : []
  const [loadingPromo, setLoadingPromo] = useState<string | null>(null)
  const [failedPromo, setFailedPromo] = useState<string | null>(null)
  const pickPromotion = async (p: PanelPromotionRow) => {
    if (loadingPromo !== null) return
    setLoadingPromo(p.id)
    setFailedPromo(null)
    const loaded = await loadPromotionForPanel(p.id, locale)
    setLoadingPromo(null)
    if (!loaded) {
      setFailedPromo(p.id)
      return
    }
    // Closed while it loaded: stays closed.
    if (useBookingPanel.getState().isOpen) openPanel({ promotion: loaded, entry, allTreatments: catalog })
  }
  const changePromotion = () => openPanel({ entry, allTreatments: catalog })
  const headerClass =
    'flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-beige-300 bg-beige/40 px-3 text-left text-sm font-semibold text-dark transition-colors hover:border-gold-600'
  const chevron = (open: boolean) => (
    <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-warm-gray transition-transform ${open ? 'rotate-180' : ''}`} />
  )
  /** A category: its name and how many treatments it lists. */
  const groupHeader = (key: string, label: string, count: number, open: boolean, rowsId: string) => (
    <button type="button" onClick={() => toggleSection(key)} aria-expanded={open} aria-controls={rowsId} className={headerClass}>
      <span>
        {label}
        <span className="ml-2 text-xs font-normal text-warm-gray">{countLabel('category', count, en)}</span>
      </span>
      {chevron(open)}
    </button>
  )
  /** The promotions and the recommendations: a pale gold block, as the old widget had them. */
  const goldSection = (
    key: string,
    kind: SectionKind,
    icon: ReactNode,
    title: string,
    count: number,
    content: () => ReactNode,
  ) => {
    const open = isOpen(key)
    const contentId = `${listId}-${kind}`
    return (
      <div className="mb-2 rounded-2xl border border-gold-200 bg-gold-50">
        <button
          type="button"
          onClick={() => toggleSection(key)}
          aria-expanded={open}
          aria-controls={contentId}
          className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-600"
        >
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold text-dark">
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-dark">{title}</span>
            <span className="block text-xs text-warm-gray">{countLabel(kind, count, en)}</span>
          </span>
          {chevron(open)}
        </button>
        {open && (
          <div id={contentId} className="px-2.5 pb-2.5">
            {content()}
          </div>
        )}
      </div>
    )
  }
  const promoMeta = (p: PanelPromotionRow) =>
    `${p.durationMinutes ? `${p.durationMinutes} min · ` : ''}${usdWhole(p.priceCents)}`
  const promoWhatsApp = (p: PanelPromotionRow) => (
    <WhatsAppBookingLink
      message={tPromo('whatsappMessage', { title: promotionName(p, en) })}
      cta="booking_panel_promotion"
      variant="link"
      className="min-h-[44px] text-xs"
    />
  )
  const stretched =
    "after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-gold-600"
  const infoClass =
    'relative z-10 -my-3 -mr-3 grid h-11 w-11 shrink-0 place-items-center rounded-full text-gold-800 transition-colors hover:text-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-600'
  /**
   * A promotion: its name (the card's tap target, unless reception books it), price,
   * length, what it includes, and the ⓘ for its text.
   */
  const promotionCard = (p: PanelPromotionRow) => {
    const name = promotionName(p, en)
    const loading = loadingPromo === p.id
    const includesOpen = openIncludes.includes(p.id)
    const includesId = `${listId}-includes-${p.id}`
    const hasDetails = promotionDescription(p, en) !== '' || p.includes.length > 0
    return (
      <div key={p.id} className="mb-2 last:mb-0">
        <div className="relative rounded-xl border border-beige-300 bg-white p-3 transition-colors focus-within:border-gold-600 hover:border-gold-600">
          <div className="flex items-start justify-between gap-3">
            {p.bookableOnline ? (
              <button
                type="button"
                onClick={() => void pickPromotion(p)}
                disabled={loadingPromo !== null}
                aria-busy={loading || undefined}
                className={`block text-left text-sm font-semibold leading-snug text-dark disabled:opacity-60 ${stretched}`}
              >
                {name}
              </button>
            ) : (
              <span className="text-sm font-semibold leading-snug text-dark">{name}</span>
            )}
            {loading ? (
              <Loader2 aria-hidden className="h-5 w-5 shrink-0 animate-spin text-gold-600" />
            ) : (
              <span className="shrink-0 text-lg font-bold leading-none text-dark">{usdWhole(p.priceCents)}</span>
            )}
          </div>
          <div className="mt-1.5 flex min-h-5 items-center justify-between gap-2 text-xs text-warm-gray">
            <span className="inline-flex items-center gap-1">
              {p.durationMinutes !== null && (
                <>
                  <Clock aria-hidden className="h-3.5 w-3.5 shrink-0" />
                  {p.durationMinutes} min
                </>
              )}
            </span>
            {hasDetails && (
              <button
                type="button"
                onClick={() => setDetails({ kind: 'promotion', promo: p })}
                aria-label={en ? `Details of ${name}` : `Detalles de ${name}`}
                aria-haspopup="dialog"
                title={en ? `Details of ${name}` : `Detalles de ${name}`}
                className={infoClass}
              >
                <Info aria-hidden className="h-4 w-4" />
              </button>
            )}
          </div>
          {p.includes.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setOpenIncludes((open) => toggled(open, p.id))}
                aria-expanded={includesOpen}
                aria-controls={includesId}
                className="relative z-10 mt-2 flex min-h-[44px] w-full items-center justify-between gap-2 border-t border-beige-200 pt-1 text-left text-xs font-semibold text-gold-800 hover:underline"
              >
                {includesLabel(p.includedCount, includesOpen, en)}
                {chevron(includesOpen)}
              </button>
              {includesOpen && (
                <ul id={includesId} className="relative z-10 space-y-1 pb-1 text-sm text-dark">
                  {p.includes.map((n, i) => (
                    <li key={`${i}-${n}`} className="flex items-start gap-2">
                      <Check aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-700" />
                      {n}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {/* Reception books it (the same treatment twice or more). */}
          {!p.bookableOnline && <div className="relative z-10 -mb-3">{promoWhatsApp(p)}</div>}
        </div>
        {failedPromo === p.id && (
          <div className="mt-1 px-1">
            <p role="alert" className="text-xs text-red-700">
              {en ? 'We couldn’t open this promotion online.' : 'No pudimos abrir esta promoción en línea.'}
            </p>
            {promoWhatsApp(p)}
          </div>
        )}
      </div>
    )
  }
  /**
   * Two tiles per row. `mixed`: the recommendations, each in the length starred, with its
   * kind. Otherwise a category: one tile per treatment, "Desde" when it has other lengths.
   */
  const tiles = (rows: ServiceRow[], mixed: boolean) => (
    <div className="grid grid-cols-2 gap-2">
      {rows.map((r) => {
        const offer = mixed ? { minutes: r.durationMinutes > 0 ? [r.durationMinutes] : [], from: false } : tileOffer(r, main)
        const name = displayName(r.name)
        const amount = usdWhole(r.priceCents)
        const price = offer.from ? (en ? `From ${amount}` : `Desde ${amount}`) : amount
        const minutes = minutesLabel(offer.minutes)
        const description = plainText(r.description)
        return (
          <TreatmentTile
            key={r.id}
            name={name}
            kind={mixed ? kindLabel(r.category, en) : null}
            price={price}
            minutes={minutes}
            onPick={() => pickFromList(r)}
            info={
              description
                ? {
                    label: en ? `Details of ${name}` : `Detalles de ${name}`,
                    onOpen: () =>
                      setDetails({ kind: 'treatment', row: r, meta: [minutes, price].filter(Boolean).join(' · '), description }),
                  }
                : undefined
            }
          />
        )
      })}
    </div>
  )
  const closeDetails = () => setDetails(null)
  const chooseClass =
    'flex min-h-[48px] items-center justify-center rounded-xl bg-gold px-4 text-base font-bold text-dark shadow-sm transition-colors hover:bg-gold-600'
  /** What an ⓘ opened, over the panel. */
  const detailsView = () => {
    if (!details) return null
    if (details.kind === 'treatment') {
      const { row } = details
      return (
        <TreatmentDetailsDialog
          locale={locale}
          details={{ title: displayName(row.name), meta: details.meta, description: details.description, includes: [] }}
          action={
            <button
              type="button"
              className={chooseClass}
              onClick={() => {
                closeDetails()
                pickFromList(row)
              }}
            >
              {en ? 'Choose this treatment' : 'Elegir este tratamiento'}
            </button>
          }
          onClose={closeDetails}
        />
      )
    }
    const p = details.promo
    return (
      <TreatmentDetailsDialog
        locale={locale}
        details={{ title: promotionName(p, en), meta: promoMeta(p), description: promotionDescription(p, en), includes: p.includes }}
        action={
          p.bookableOnline ? (
            <button
              type="button"
              className={chooseClass}
              onClick={() => {
                closeDetails()
                void pickPromotion(p)
              }}
            >
              {en ? 'Choose this promotion' : 'Elegir esta promoción'}
            </button>
          ) : (
            <div className="flex min-h-[44px] items-center justify-center">{promoWhatsApp(p)}</div>
          )
        }
        onClose={closeDetails}
      />
    )
  }

  const add = (r: ServiceRow) => addTreatment(toPanelTreatment(r))
  // A pick from the list closes its sections, and the list grows shorter under the
  // finger: bring the chosen card back into view, with its lengths ("Desde" on the
  // tile promised them), instead of leaving the panel on the extras.
  const bodyRef = useRef<HTMLDivElement>(null)
  const revealRef = useRef<number | null>(null)
  const pickFromList = (r: ServiceRow) => {
    revealRef.current = r.id
    add(r)
  }
  useLayoutEffect(() => {
    const id = revealRef.current
    if (id === null) return
    revealRef.current = null
    bodyRef.current?.querySelector(`[data-chosen-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
  })

  return (
    <>
      <PanelBody>
        {/* No box of its own: only here to find the chosen card in. */}
        <div ref={bodyRef} className="contents">
          <PanelHeading
            title={isPromotion ? (en ? 'Your promotion' : 'Tu promoción') : en ? 'Your treatment' : 'Tu tratamiento'}
            sub={
              treatments.length === 0
                ? en ? 'Choose a treatment.' : 'Elige un tratamiento.'
                : en ? 'You can add extras; we adjust the length.' : 'Puedes sumar complementos; ajustamos la duración.'
            }
          />
          <PartySwitch locale={locale} eligible={forTwo} />

          {isPromotion ? (
            <div className="mb-2 rounded-2xl border-[1.5px] border-gold-600 bg-gold-50 p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-gold-700">
                  {en ? 'Promotion' : 'Promoción'}
                </p>
                {/* Back to the list, for another promotion or a treatment. */}
                <button
                  type="button"
                  onClick={changePromotion}
                  className="-my-3 -mr-2 min-h-[44px] shrink-0 px-2 text-xs font-bold text-gold-700 hover:underline"
                >
                  {en ? 'Change' : 'Cambiar'}
                </button>
              </div>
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
          {/* Beside a promotion, extra treatments are cards of their own (the promotion's are listed in it). */}
          {(!isPromotion || included.length > 0) && extras.map((t) => treatmentCard(t))}

          {/* The list stays under what is chosen, to add more (owner, Dec 9 2026): the
              promotions, the recommendations, then each category, as the old widget had them. */}
          {mode !== 'reschedule' && (
            <div id={listId} className="mt-1">
              {treatments.length > 0 && (
                <p className="mb-2 mt-4 text-[11px] uppercase tracking-[0.08em] text-warm-gray">
                  {en ? 'Add another treatment · optional' : 'Añade otro tratamiento · opcional'}
                </p>
              )}
              {promos.length > 0 &&
                goldSection(
                  PROMOTIONS_GROUP,
                  'promotions',
                  <Tag className="h-4 w-4" />,
                  en ? 'Active promotions' : 'Promociones activas',
                  promos.length,
                  () => promos.map(promotionCard),
                )}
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
              {recommended.length > 0 &&
                goldSection(
                  RECOMMENDED_GROUP,
                  'recommended',
                  <Star className="h-4 w-4" />,
                  en ? 'Our recommendations' : 'Nuestras recomendaciones',
                  recommended.length,
                  () => tiles(recommended, true),
                )}
              {/* Each category starts closed and opens on a tap (owner, Dec 9 2026); rows
                  without a category have no heading to tap, so they show as they are. */}
              {byCategory(addable).map((g, i) => {
                const open = !g.category || isOpen(g.category)
                const rowsId = `${listId}-cat-${i}`
                return (
                  <div key={g.category || '-'} className="mb-2">
                    {g.category && groupHeader(g.category, g.category, g.rows.length, open, rowsId)}
                    {open && (
                      <div id={rowsId} className={g.category ? 'mt-2' : ''}>
                        {tiles(g.rows, false)}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* Extras complete a treatment: none offered before one is chosen. */}
          {!FEATURES.addonsStep && treatments.length > 0 && addonRows.length > 0 && (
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
        </div>
      </PanelBody>
      <PanelFooter
        locale={locale}
        summary={
          treatments.length > 0 ? { left: `${minutes} min`, right: `${usdWhole(priceCents)} + ITBMS` } : undefined
        }
        onNext={next}
        nextDisabled={treatments.length === 0}
      />
      {detailsView()}
    </>
  )
}
