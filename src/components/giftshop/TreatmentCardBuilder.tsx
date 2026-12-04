'use client'

import { useEffect, useEffectEvent, useId, useRef, useState, type JSX } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronDown } from 'lucide-react'
import { usd, usdWhole } from '@/lib/money'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import {
  MAX_QTY_PER_TREATMENT,
  builderGroups,
  builderMessageKey,
  priceTreatmentCard,
  setPromotion,
  setTreatmentQty,
  startingSelection,
  type BuilderGroup,
  type TreatmentCardOptions,
  type TreatmentCardPrice,
  type TreatmentSelection,
} from '@/lib/giftshop/treatmentCard'

export interface BuiltTreatmentCard {
  selection: TreatmentSelection
  price: TreatmentCardPrice
}

const GROUP_LABEL = { body: 'groupBody', facial: 'groupFacial', addon: 'groupAddon', promos: 'groupPromos' } as const

const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/50'
const stepperCls = `flex h-11 w-11 items-center justify-center rounded-lg border border-beige bg-white text-lg leading-none text-dark transition-colors hover:border-gold/60 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:border-beige ${focusRing}`

// The buyer picks treatments, add-ons or one promotion and watches the total as
// they go. Every figure comes from priceTreatmentCard, the same function the
// checkout server runs, so what is shown here is what the server will charge.
export function TreatmentCardBuilder({
  locale,
  options,
  initialPromotionId,
  onChange,
}: {
  locale: 'es' | 'en'
  options: TreatmentCardOptions
  initialPromotionId?: string | null
  onChange: (built: BuiltTreatmentCard | null) => void // null while the selection is not a valid card
}): JSX.Element {
  const t = useTranslations('giftShop')
  const baseId = useId()
  const [selection, setSelection] = useState<TreatmentSelection>(() => startingSelection(options, initialPromotionId))
  // A promotion named by a link starts chosen, so its group starts open to show it.
  const [openGroups, setOpenGroups] = useState<ReadonlySet<BuilderGroup>>(() =>
    new Set<BuilderGroup>(selection.promotionId ? ['promos'] : [])
  )
  const plusButtons = useRef(new Map<number, HTMLButtonElement>())

  const result = priceTreatmentCard(selection, options)

  // Reported from an effect so the first selection (a linked promotion) is
  // reported too; an effect event keeps a new onChange from re-reporting.
  const report = useEffectEvent((s: TreatmentSelection) => {
    const priced = priceTreatmentCard(s, options)
    onChange(priced.ok ? { selection: s, price: priced.price } : null)
  })
  useEffect(() => {
    report(selection)
  }, [selection])

  const toggleGroup = (group: BuilderGroup) =>
    setOpenGroups((prev) => {
      const next = new Set(prev)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })

  const qtyOf = (id: number) => selection.treatments.find((x) => x.id === id)?.qty ?? 0

  const changeQty = (id: number, qty: number) => {
    setSelection(setTreatmentQty(selection, id, qty))
    // The minus button disappears at zero; keep focus on the row instead of losing it.
    if (qty === 0) plusButtons.current.get(id)?.focus()
  }

  const promotionTitle = (p: TreatmentCardOptions['promotions'][number]) =>
    locale === 'en' ? p.titleEn ?? p.titleEs : p.titleEs

  const renderGroup = (group: BuilderGroup) => {
    const headerId = `${baseId}-${group}-header`
    const panelId = `${baseId}-${group}-panel`
    const isOpen = openGroups.has(group)
    return (
      <div key={group} className="bg-white rounded-2xl shadow-card">
        <h2 className="text-lg font-display font-semibold text-dark">
          <button
            type="button"
            id={headerId}
            aria-expanded={isOpen}
            aria-controls={panelId}
            onClick={() => toggleGroup(group)}
            className={`flex w-full min-h-[44px] items-center justify-between gap-3 rounded-2xl px-5 py-4 text-left ${focusRing}`}
          >
            {t(GROUP_LABEL[group])}
            <ChevronDown aria-hidden className={`h-5 w-5 shrink-0 text-warm-gray transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </h2>
        <div id={panelId} hidden={!isOpen} className="px-5 pb-4">
          {group === 'promos' ? (
            <div role="radiogroup" aria-labelledby={headerId} className="space-y-2">
              {options.promotions.map((p) => {
                const chosen = selection.promotionId === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={chosen}
                    // Choosing the chosen promotion again takes it off the card.
                    onClick={() => setSelection(setPromotion(selection, chosen ? null : p.id))}
                    className={`flex w-full min-h-[44px] items-start justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${focusRing} ${
                      chosen ? 'border-gold bg-gold/15' : 'border-beige bg-white hover:border-gold/60'
                    }`}
                  >
                    <span className="min-w-0 break-words">
                      <span className="block text-sm font-semibold text-dark">{promotionTitle(p)}</span>
                      <span className="mt-0.5 block text-xs text-warm-gray">{formatTreatmentNames(p.services)}</span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold text-gold-600 tabular-nums">{usdWhole(p.priceCents)}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <ul className="divide-y divide-beige">
              {options.treatments
                .filter((tr) => tr.group === group)
                .map((tr) => {
                  const qty = qtyOf(tr.id)
                  const atMax = qty >= MAX_QTY_PER_TREATMENT
                  return (
                    <li key={tr.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0 break-words">
                        <p className="text-sm font-semibold text-dark">{tr.name}</p>
                        <p className="text-xs text-warm-gray tabular-nums">
                          {tr.durationMinutes ? `${tr.durationMinutes} min · ` : ''}
                          <span className="font-semibold text-gold-600">{usdWhole(tr.priceCents)}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center">
                        {qty > 0 && (
                          <>
                            <button
                              type="button"
                              aria-label={`${t('remove')} ${tr.name}`}
                              onClick={() => changeQty(tr.id, qty - 1)}
                              className={stepperCls}
                            >
                              −
                            </button>
                            <span className="w-8 text-center text-sm font-semibold text-dark tabular-nums">{qty}</span>
                          </>
                        )}
                        <button
                          type="button"
                          ref={(el) => {
                            if (el) plusButtons.current.set(tr.id, el)
                            else plusButtons.current.delete(tr.id)
                          }}
                          aria-label={`${t('add')} ${tr.name}`}
                          // aria-disabled, not disabled: the button keeps focus when the limit is reached.
                          aria-disabled={atMax}
                          onClick={() => {
                            if (!atMax) changeQty(tr.id, qty + 1)
                          }}
                          className={stepperCls}
                        >
                          +
                        </button>
                      </div>
                    </li>
                  )
                })}
            </ul>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">{builderGroups(options).map(renderGroup)}</div>

      <section aria-labelledby={`${baseId}-gift`} className="bg-white rounded-2xl shadow-card p-6">
        <h2 id={`${baseId}-gift`} className="font-display font-semibold text-dark">
          {t('yourGift')}
        </h2>
        <div aria-live="polite">
          {result.ok ? (
            <>
              <p className="mt-1 text-sm text-warm-gray break-words">{formatTreatmentNames(result.price.names)}</p>
              <dl className="mt-4 bg-beige/60 rounded-xl p-4 text-sm space-y-1 tabular-nums">
                <div className="flex justify-between text-warm-gray">
                  <dt>{t('subtotal')}</dt>
                  <dd>{usd(result.price.subtotalCents)}</dd>
                </div>
                <div className="flex justify-between text-warm-gray">
                  <dt>{t('itbms')}</dt>
                  <dd>{usd(result.price.itbmsCents)}</dd>
                </div>
                <div className="flex justify-between font-bold text-dark border-t border-beige pt-1">
                  <dt>{t('total')}</dt>
                  <dd>{usd(result.price.totalCents)}</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-warm-gray">{t('builderNote')}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-warm-gray">{t(builderMessageKey(result.error))}</p>
          )}
        </div>
      </section>
    </div>
  )
}
