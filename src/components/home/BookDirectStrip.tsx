'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ChevronRight, Loader2 } from 'lucide-react'
import { loadPromotionForPanel, type PanelPromotion } from '@/lib/bookingPanel/entryOptions'
import { useBookingPanel, type OpenOptions } from '@/lib/bookingPanel/store'
import { DEFAULT_SPA_ID, KNOWN_SPAS, readRememberedSpa, rememberSpa } from '@/lib/bookingPanel/spas'
import { timePassed, type NextTime, type NextTimesAnswer } from '@/lib/home/nextTimes'
import type { StripPromotion, StripTreatment } from '@/lib/home/strip'
import {
  cardName,
  openForAgain,
  openForCard,
  openForPromotionSeeTimes,
  openForPromotionTime,
  openForSeeTimes,
  openForTime,
  reservarHref,
  stripPrice,
  visibleCards,
  type AgainCard,
} from '@/lib/home/stripActions'
import { usePortalStore, selectIsAuthenticated } from '@/lib/portal/store'
import { track } from '@/lib/track'
import { cn } from '@/lib/utils'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import {
  CardBody,
  CardButton,
  CardDetails,
  CardLink,
  CardName,
  ChipPlaceholder,
  InfoButton,
  LinkArrow,
  SeeTimesChip,
  SpaToggle,
  TimeChip,
  focusRing,
  rowClass,
  type CardDetailsContent,
} from './BookDirectStripParts'

// "Reserva directo": the homepage's booking strip, right under the hero. Cards
// open the booking panel; each shows the next free time at the visitor's spa as
// a chip that opens the panel on that time. With the panel off, cards link to
// /reservar and show no times, no spa and no "Reservar de nuevo".

type Tab = 'treatments' | 'promotions'
type Kind = 'card' | 'time' | 'again' | 'whatsapp' | 'see_times' | 'info' | 'category'

/** The shortcuts under the cards: each opens the booking panel's list on its category (matched by name start). */
const CATEGORY_SHORTCUTS = [
  { key: 'facial', label: 'categoryFacial' },
  { key: 'masaje', label: 'categoryMassage' },
  { key: 'ritual', label: 'categoryRitual' },
] as const
type Times = NextTimesAnswer | 'failed'

const ID = 'reserva-directo'

// The remembered spa lives in localStorage, which the server can't read: null
// until hydrated, so the server's HTML and the first client render agree.
const noSubscribe = () => () => {}
const rememberedOrDefault = () => readRememberedSpa() ?? DEFAULT_SPA_ID
const beforeMount = () => null

const isAnswer = (v: unknown): v is NextTimesAnswer =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as NextTimesAnswer).treatments === 'object' &&
  typeof (v as NextTimesAnswer).promotions === 'object'

const isAgain = (v: unknown): v is AgainCard =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as AgainCard).treatment?.id === 'number' &&
  typeof (v as AgainCard).treatment?.name === 'string'

const openPanel = (o: OpenOptions) => useBookingPanel.getState().open(o)
const promotionEntry = (p: PanelPromotion): OpenOptions => ({ promotion: p, entry: 'home' })

interface BookDirectStripProps {
  locale: string
  treatments: StripTreatment[]
  promotions: StripPromotion[]
  /** FEATURES.bookingPanel: times, the spa, "Reservar de nuevo" and the panel only while on. */
  panelOn: boolean
}

export function BookDirectStrip({ locale, treatments, promotions, panelOn }: BookDirectStripProps) {
  const t = useTranslations('home.strip')
  const tLoc = useTranslations('home.locations')
  const tPromo = useTranslations('promotions')
  const lang = locale === 'en' ? 'en' : 'es'

  const remembered = useSyncExternalStore<number | null>(noSubscribe, rememberedOrDefault, beforeMount)
  const [picked, setPicked] = useState<number | null>(null)
  const spaId = remembered === null ? null : (picked ?? remembered)
  const known = KNOWN_SPAS.find((s) => s.id === spaId)
  const spa = known ? { id: known.id, name: known.name } : null

  // The tab tapped; the one shown is that one while it has cards (see `tabs` below).
  // Promociones first (owner, Dec 9 2026); Tratamientos when there is no promotion.
  const [chosenTab, setTab] = useState<Tab>('promotions')
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ treatments: null, promotions: null })
  // The card whose ⓘ details are open.
  const [infoOf, setInfoOf] = useState<{ kind: 'treatment'; id: number } | { kind: 'promotion'; id: string } | null>(null)
  // No cards, no strip: nothing is asked.
  const hasCards = treatments.length + promotions.length > 0

  // Next free times, one answer per spa: a late answer for another spa is kept
  // under that spa and never shows on this one.
  const [timesBySpa, setTimesBySpa] = useState<Record<number, Times>>({})
  const askedTimes = useRef(new Set<number>())
  useEffect(() => {
    if (!panelOn || !hasCards || spaId === null || askedTimes.current.has(spaId)) return
    askedTimes.current.add(spaId)
    const id = spaId
    fetch(`/api/home/next-times?locationId=${id}`)
      .then(async (res) => {
        const body: unknown = res.ok ? await res.json() : null
        if (!isAnswer(body)) throw new Error('no answer')
        setTimesBySpa((s) => ({ ...s, [id]: body }))
      })
      .catch(() => setTimesBySpa((s) => ({ ...s, [id]: 'failed' })))
  }, [panelOn, hasCards, spaId])

  // "Reservar de nuevo": per signed-in client and spa, so a different sign-in never sees another's.
  // It shows on the Tratamientos tab, which exists only with treatment cards.
  const signedIn = usePortalStore(selectIsAuthenticated)
  const userId = usePortalStore((s) => s.user?.id ?? null)
  const againKey =
    panelOn && treatments.length > 0 && signedIn && userId && spaId !== null ? `${userId}:${spaId}` : null
  const [againBy, setAgainBy] = useState<Record<string, AgainCard | null>>({})
  const askedAgain = useRef(new Set<string>())
  useEffect(() => {
    if (!againKey || spaId === null || askedAgain.current.has(againKey)) return
    askedAgain.current.add(againKey)
    const key = againKey
    fetch(`/api/home/again?locationId=${spaId}`)
      .then(async (res) => {
        const body = (res.ok ? await res.json() : null) as { again?: unknown } | null
        const found = body?.again
        setAgainBy((s) => ({ ...s, [key]: isAgain(found) ? found : null }))
      })
      .catch(() => setAgainBy((s) => ({ ...s, [key]: null })))
  }, [againKey, spaId])

  // A promotion is read before the panel opens on it, as its buttons elsewhere
  // do; when the panel can't take it, its card offers WhatsApp instead.
  const [loadingPromo, setLoadingPromo] = useState<string | null>(null)
  const [failedPromos, setFailedPromos] = useState<ReadonlySet<string>>(() => new Set())
  const openPromotion = useCallback(
    async (id: string, options: (p: PanelPromotion) => OpenOptions) => {
      if (loadingPromo !== null) return
      setLoadingPromo(id)
      const loaded = await loadPromotionForPanel(id, locale)
      setLoadingPromo(null)
      if (loaded) openPanel(options(loaded))
      else setFailedPromos((s) => new Set(s).add(id))
    },
    [locale, loadingPromo],
  )

  if (!hasCards) return null

  const times = spaId === null ? undefined : timesBySpa[spaId]
  const answer = times && times !== 'failed' ? times : null
  const shownTreatments = visibleCards(treatments, answer?.offered ?? null)
  const again = againKey ? againBy[againKey] : null
  // A tab with no cards is not shown; the strip then opens on the other.
  const tabs = (['promotions', 'treatments'] as const).filter((k) =>
    k === 'treatments' ? shownTreatments.length > 0 : promotions.length > 0,
  )
  const tab = tabs.includes(chosenTab) ? chosenTab : tabs[0]

  /** Positions count the cards of the tab from 1; the "Reservar de nuevo" line above them is 0. */
  const report = (kind: Kind, id: number | string, position: number) =>
    track('home_strip_click', {
      locale,
      locationId: panelOn && spaId !== null ? spaId : undefined,
      meta: { kind, tab, id, position },
    })

  const chooseSpa = (id: number) => {
    rememberSpa(id)
    setPicked(id)
  }
  // The panel's spa step marks the remembered spa: a first visit shows Costa del
  // Este without one written, so a card tap writes the spa the strip showed.
  const keepShownSpa = () => {
    if (spaId !== null) rememberSpa(spaId)
  }

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const step = e.key === 'ArrowRight' ? 1 : tabs.length - 1
    const next = tabs[(tabs.indexOf(tab) + step) % tabs.length]
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  /** The chip beside a card, from this spa's answer: undefined = not looked up, null = no time in the next days. */
  const chip = (at: NextTime | null | undefined, onTime: (at: NextTime) => void, onSeeTimes: () => void): ReactNode => {
    if (times === 'failed') return null
    if (times === undefined) return <ChipPlaceholder />
    if (at === undefined) return null
    // Rendered only once the answer arrived (after mount): "now" is the visitor's clock.
    // A time already begun is never offered as a time, as the panel would not offer it.
    if (at === null || timePassed(at, new Date())) return <SeeTimesChip label={t('seeTimes')} onClick={onSeeTimes} />
    return <TimeChip at={at} lang={lang} onClick={() => onTime(at)} />
  }

  const meta = (minutes: number | null, cents: number) =>
    [minutes && minutes > 0 ? t('minutes', { n: minutes }) : null, cents > 0 ? stripPrice(cents) : null]
      .filter(Boolean)
      .join(' · ')

  const bookTreatment = (c: StripTreatment, position: number) => {
    report('card', c.id, position)
    keepShownSpa()
    openPanel(openForCard(c))
  }
  const bookPromotion = (p: StripPromotion, position: number) => {
    report('card', p.id, position)
    keepShownSpa()
    void openPromotion(p.id, promotionEntry)
  }
  const promoTitle = (p: StripPromotion) => (lang === 'en' && p.titleEn?.trim() ? p.titleEn : p.titleEs)
  const promoDescription = (p: StripPromotion) =>
    (lang === 'en' && p.descriptionEn?.trim() ? p.descriptionEn : p.descriptionEs) ?? ''

  /** The ⓘ of a card with something to tell; none when it has no description (nor, for a promotion, treatments). */
  const infoButton = (name: string, has: boolean, onOpen: () => void): ReactNode =>
    has ? <InfoButton label={lang === 'en' ? `Details of ${name}` : `Detalles de ${name}`} onClick={onOpen} /> : undefined

  const treatmentRow = (c: StripTreatment, i: number) => {
    const position = i + 1
    const name = cardName(c.name, c.durationMinutes)
    const info = infoButton(name, !!c.description, () => {
      report('info', c.id, position)
      setInfoOf({ kind: 'treatment', id: c.id })
    })
    const metaLine = meta(c.durationMinutes, c.priceCents)
    if (!panelOn) {
      return (
        <li key={c.id} className={rowClass}>
          <CardBody
            photo={c.photo}
            title={
              <CardLink href={reservarHref(locale, { kind: 'treatment', id: c.id })} onClick={() => report('card', c.id, position)}>
                {name}
              </CardLink>
            }
            meta={metaLine}
            info={info}
          />
          <LinkArrow />
        </li>
      )
    }
    return (
      <li key={c.id} className={rowClass}>
        <CardBody
          photo={c.photo}
          title={<CardButton onClick={() => bookTreatment(c, position)}>{name}</CardButton>}
          meta={metaLine}
          info={info}
        />
        {chip(
          answer?.treatments[String(c.id)],
          (at) => {
            report('time', c.id, position)
            if (spa) openPanel(openForTime(c, spa, at))
          },
          () => {
            report('see_times', c.id, position)
            if (spa) openPanel(openForSeeTimes(c, spa))
          },
        )}
      </li>
    )
  }

  const promotionRow = (p: StripPromotion, i: number) => {
    const position = i + 1
    const title = promoTitle(p)
    const metaLine = meta(p.durationMinutes, p.priceCents)
    const info = infoButton(title, !!promoDescription(p) || (p.includes?.length ?? 0) > 0, () => {
      report('info', p.id, position)
      setInfoOf({ kind: 'promotion', id: p.id })
    })
    const failed = failedPromos.has(p.id)

    // Reception books it: more than one of the same treatment, or the panel couldn't take it.
    if (!p.bookableOnline || failed) {
      return (
        <li key={p.id} className={rowClass}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <CardBody photo={p.photo} title={<CardName>{title}</CardName>} meta={metaLine} info={info} />
            </div>
            {failed && (
              <p role="status" className="mt-2 text-xs text-warm-gray">
                {lang === 'en'
                  ? 'We couldn’t open online booking for this promotion.'
                  : 'No pudimos abrir la reserva en línea de esta promoción.'}
              </p>
            )}
            <div className="mt-2" onClick={() => report('whatsapp', p.id, position)}>
              <WhatsAppBookingLink
                message={tPromo('whatsappMessage', { title })}
                cta="home_strip"
                variant="link"
                className="text-xs"
              />
            </div>
          </div>
        </li>
      )
    }
    if (!panelOn) {
      return (
        <li key={p.id} className={rowClass}>
          <CardBody
            photo={p.photo}
            title={
              <CardLink href={reservarHref(locale, { kind: 'promotion', id: p.id })} onClick={() => report('card', p.id, position)}>
                {title}
              </CardLink>
            }
            meta={metaLine}
            info={info}
          />
          <LinkArrow />
        </li>
      )
    }
    const loading = loadingPromo === p.id
    return (
      <li key={p.id} className={rowClass} aria-busy={loading || undefined}>
        <CardBody
          photo={p.photo}
          title={
            <CardButton disabled={loading} onClick={() => bookPromotion(p, position)}>
              {title}
            </CardButton>
          }
          meta={metaLine}
          info={info}
        />
        {loading ? (
          <Loader2 aria-hidden className="mx-3 h-5 w-5 flex-none animate-spin text-gold-600" />
        ) : (
          chip(
            answer?.promotions[p.id],
            (at) => {
              report('time', p.id, position)
              if (spa) void openPromotion(p.id, (loaded) => openForPromotionTime(loaded, spa, at))
            },
            () => {
              report('see_times', p.id, position)
              if (spa) void openPromotion(p.id, (loaded) => openForPromotionSeeTimes(loaded, spa))
            },
          )
        )}
      </li>
    )
  }

  // A shortcut opens the panel's list on that category (no treatment chosen).
  const openCategory = (key: string, position: number) => {
    report('category', key, position)
    keepShownSpa()
    openPanel({ category: key, entry: 'home' })
  }

  // The open ⓘ: what it shows, and its "Reservar" (as the card's own tap does).
  const bookLabel = lang === 'en' ? 'Book' : 'Reservar'
  const closeInfo = () => setInfoOf(null)
  let details: CardDetailsContent | null = null
  let detailsAction: ReactNode = null
  if (infoOf?.kind === 'treatment') {
    const i = treatments.findIndex((c) => c.id === infoOf.id)
    const c = treatments[i]
    if (c) {
      details = { name: cardName(c.name, c.durationMinutes), meta: meta(c.durationMinutes, c.priceCents), description: c.description ?? '', includes: [] }
      detailsAction = panelOn ? (
        <button type="button" autoFocus className="btn-primary w-full" onClick={() => { closeInfo(); bookTreatment(c, i + 1) }}>
          {bookLabel}
        </button>
      ) : (
        <Link href={reservarHref(locale, { kind: 'treatment', id: c.id })} className="btn-primary block w-full text-center">
          {bookLabel}
        </Link>
      )
    }
  } else if (infoOf?.kind === 'promotion') {
    const i = promotions.findIndex((x) => x.id === infoOf.id)
    const p = promotions[i]
    if (p) {
      const title = promoTitle(p)
      details = { name: title, meta: meta(p.durationMinutes, p.priceCents), description: promoDescription(p), includes: p.includes ?? [] }
      detailsAction =
        !p.bookableOnline || failedPromos.has(p.id) ? (
          <WhatsAppBookingLink message={tPromo('whatsappMessage', { title })} cta="home_strip" />
        ) : panelOn ? (
          <button type="button" autoFocus className="btn-primary w-full" onClick={() => { closeInfo(); bookPromotion(p, i + 1) }}>
            {bookLabel}
          </button>
        ) : (
          <Link href={reservarHref(locale, { kind: 'promotion', id: p.id })} className="btn-primary block w-full text-center">
            {bookLabel}
          </Link>
        )
    }
  }

  return (
    <section id={ID} data-sticky-hide aria-labelledby={`${ID}-title`} className="scroll-mt-20 bg-cream py-6 md:py-12">
      <div className="container-spa">
        {/* Phones: title and spa on one line, tabs under. Computers: title, then tabs and spa on one line. */}
        <div className="flex flex-wrap items-center justify-between gap-3 md:items-end md:border-b md:border-beige-300">
          <h2 id={`${ID}-title`} className="order-1 font-display text-2xl font-semibold text-dark md:basis-full md:text-3xl">
            {t('title')}
          </h2>
          {panelOn && (
            <SpaToggle label={tLoc('title')} spaId={spaId} onChoose={chooseSpa} className="order-2 md:order-3 md:mb-2" />
          )}
          <div
            role="tablist"
            onKeyDown={onTabKey}
            className="order-3 flex basis-full gap-6 border-b border-beige-300 text-sm md:order-2 md:basis-auto md:border-b-0"
          >
            {tabs.map((k) => (
              <button
                key={k}
                ref={(el) => {
                  tabRefs.current[k] = el
                }}
                type="button"
                role="tab"
                id={`${ID}-tab-${k}`}
                aria-selected={tab === k}
                aria-controls={`${ID}-panel`}
                tabIndex={tab === k ? 0 : -1}
                onClick={() => setTab(k)}
                className={cn(
                  '-mb-px border-b-2 py-2 transition-colors',
                  focusRing,
                  tab === k ? 'border-gold font-semibold text-dark' : 'border-transparent text-warm-gray hover:text-dark',
                )}
              >
                {t(k)}
              </button>
            ))}
          </div>
        </div>

        <div role="tabpanel" id={`${ID}-panel`} aria-labelledby={`${ID}-tab-${tab}`}>
          {tab === 'treatments' && again && spa && (
            <button
              type="button"
              onClick={() => {
                report('again', again.treatment.id, 0)
                openPanel(openForAgain(again, spa))
              }}
              className={cn(
                'mt-3 flex w-full items-center gap-2 rounded-xl border border-beige-300 bg-white px-3 py-2.5 text-left text-sm md:mt-4 md:max-w-xl',
                focusRing,
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="text-warm-gray">{t('again')} · </span>
                <span className="font-semibold text-dark">{again.treatment.name}</span>
                {again.staff && <span className="text-dark">{` ${t('with')} ${again.staff.name}`}</span>}
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 flex-none text-warm-gray-400" />
            </button>
          )}
          <ul className="divide-y divide-beige-200 md:mt-4 md:grid md:grid-cols-2 md:gap-4 md:divide-y-0 lg:grid-cols-3">
            {tab === 'treatments' ? shownTreatments.map(treatmentRow) : promotions.map(promotionRow)}
          </ul>
        </div>

        {panelOn && (
          <div className="mt-5 md:mt-8">
            <p className="text-[11px] uppercase tracking-[0.08em] text-warm-gray">{t('browse')}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {CATEGORY_SHORTCUTS.map((c, i) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => openCategory(c.key, i + 1)}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1 rounded-full border border-beige-300 bg-white px-4 text-sm font-semibold text-dark transition-colors hover:border-gold-600',
                    focusRing,
                  )}
                >
                  {t(c.label)}
                  <ChevronRight aria-hidden className="h-4 w-4 text-warm-gray-400" />
                </button>
              ))}
            </div>
          </div>
        )}

        <Link
          href={`/${locale}/menu`}
          className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-dark underline decoration-gold decoration-2 underline-offset-4 transition-colors hover:text-gold-700 md:mt-6"
        >
          {t('menu')} →
        </Link>
      </div>
      <CardDetails content={details} lang={lang} action={detailsAction} onClose={closeInfo} />
    </section>
  )
}
