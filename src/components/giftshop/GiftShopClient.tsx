'use client'

import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, Gift } from 'lucide-react'
import { track } from '@/lib/track'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import { PhoneInput } from '@/components/shared/PhoneInput'
import { FEATURES } from '@/lib/nav'
import { useBagStore } from '@/lib/bag/store'
import { ShopStepHeader } from './ShopStepHeader'
import { ShopBottomBar } from './ShopBottomBar'
import { TreatmentCardBuilder, type BuiltTreatmentCard } from './TreatmentCardBuilder'
import { recapLine } from '@/lib/giftshop/recap'
import { chooseDelivery, contactBagFields, deliveryOptions, pickupBagFields, pickupBranchError } from '@/lib/giftshop/deliveryChoice'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'
import { treatmentCardName, promotionIdFromSearch, shownPickMode, type PickMode, type TreatmentCardOptions } from '@/lib/giftshop/treatmentCard'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import { usd, usdWhole } from '@/lib/money'
import GiftPicture from './GiftPicture'
import { previewSource } from '@/lib/giftshop/previewSource'
import { cardCaption, shopGridColumns } from '@/lib/giftshop/shopCards'

// How many cards go in a row on a computer; on a phone each card is a row of
// its own. Whole class names, so the stylesheet keeps them.
const GRID_COLUMNS = { 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4' } as const

interface CatalogItem {
  id: string
  kind: 'monetary' | 'experience'
  name_es: string
  name_en: string
  description_es: string | null
  description_en: string | null
  amount_cents: number
  itbms_cents: number
  sale_amount_cents?: number | null
  discount_percent?: number | null
  image_url: string | null
  badge_es: string | null
  badge_en: string | null
  default_design_slug?: string | null
  /** Months the card stays valid; null = the default year. */
  validity_months?: number | null
}

interface CatalogResponse {
  shopEnabled: boolean
  whatsappDeliveryEnabled?: boolean
  treatmentCards?: boolean
  /** Spas where a physical card can be picked up; empty = no pick-up. */
  pickupBranches?: { id: string; name: string }[]
  /** Whether the shop asks "De parte de". */
  senderNameEnabled?: boolean
  items: CatalogItem[]
}

type Step = 'pick' | 'details' | 'pay'

type DeliveryMethod = 'email' | 'whatsapp' | 'self' | 'pickup'
type FieldErrors = Partial<Record<'recipientName' | 'recipientEmail' | 'recipientPhone' | 'pickupConfigId' | 'buyerName' | 'buyerEmail', string>>

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const DELIVERY_LABEL = {
  email: 'deliveryEmail',
  whatsapp: 'deliveryWhatsapp',
  self: 'deliverySelf',
  pickup: 'deliveryPickup',
} as const satisfies Record<DeliveryMethod, string>

// Label above, control, then hint or error below. Errors are linked to the
// control through aria-describedby so screen readers read them in place.
function Field({
  id,
  label,
  required,
  hint,
  error,
  labelFor = true,
  children,
}: {
  id: string
  label: string
  required?: boolean
  hint?: string
  error?: string
  labelFor?: boolean
  children: ReactNode
}) {
  const LabelTag = labelFor ? 'label' : 'span'
  return (
    <div>
      <LabelTag {...(labelFor ? { htmlFor: id } : {})} className="block text-sm font-medium text-dark mb-1.5">
        {label}
        {required && <span className="text-gold-600"> *</span>}
      </LabelTag>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-warm-gray">{hint}</p>
      ) : null}
    </div>
  )
}

// 3-step shop: Elige → Personaliza → Paga (hosted Tilopay redirect).
export function GiftShopClient({ locale }: { locale: string }) {
  const t = useTranslations('giftShop')
  const tCommon = useTranslations('common')
  const en = locale === 'en'
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null)
  const [step, setStep] = useState<Step>('pick')
  const [item, setItem] = useState<CatalogItem | null>(null)
  const [form, setForm] = useState({
    deliveryMethod: 'email' as DeliveryMethod,
    recipientName: '',
    fromName: '',
    recipientEmail: '',
    recipientPhone: '',
    message: '',
    scheduledDate: '',
    pickupConfigId: '',
    buyerName: '',
    buyerEmail: '',
    buyerPhone: '',
    website: '', // honeypot
  })
  // Fixed at first render: the preview's "valid until" is about today.
  const [now] = useState(() => new Date())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [justAdded, setJustAdded] = useState(false)
  // Gifts of treatments. A "Regalar esta promoción" link names a promotion; the
  // shop then opens on the treatments builder with it chosen.
  const [initialPromotionId, setInitialPromotionId] = useState<string | null>(null)
  const [modeChoice, setModeChoice] = useState<PickMode | null>(null)
  const [treatmentOptions, setTreatmentOptions] = useState<TreatmentCardOptions | null>(null)
  const [treatmentOptionsFailed, setTreatmentOptionsFailed] = useState(false)
  const [built, setBuilt] = useState<BuiltTreatmentCard | null>(null)
  const [custom, setCustom] = useState<BuiltTreatmentCard | null>(null)
  // A new key gives the next gift an empty builder once one is in the bag.
  const [builderKey, setBuilderKey] = useState(0)
  const addGiftCardToBag = useBagStore((s) => s.addGiftCard)
  const openBag = useBagStore((s) => s.openBag)

  const setField = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm({ ...form, [key]: value })
    if (key in fieldErrors) setFieldErrors(({ [key as keyof FieldErrors]: _omit, ...rest }) => rest)
  }

  // The link is read after the first render so it matches the server's. The
  // catalog and the treatments arrive later, so the id is already set when the
  // tab opens and when the builder mounts.
  useEffect(() => {
    setInitialPromotionId(promotionIdFromSearch(window.location.search))
  }, [])

  useEffect(() => {
    fetch('/api/giftcards/catalog')
      .then((r) => r.json())
      .then((data) => {
        setCatalog(data)
        track('giftshop_view', { locale })
      })
      .catch(() => setCatalog({ shopEnabled: false, items: [] }))
  }, [locale])

  const treatmentsOffered = !!catalog?.treatmentCards && FEATURES.bag
  const mode = shownPickMode(treatmentsOffered, modeChoice, !!initialPromotionId)

  // The treatments are fetched the first time the builder is shown, and again
  // only when the buyer asks to retry after a failure.
  useEffect(() => {
    if (mode !== 'treatments' || treatmentOptions || treatmentOptionsFailed) return
    let alive = true
    fetch('/api/giftcards/treatment-options')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!alive) return
        if (data?.enabled !== true) throw new Error('treatment cards are off')
        setTreatmentOptions({ treatments: data.treatments ?? [], promotions: data.promotions ?? [] })
      })
      .catch(() => alive && setTreatmentOptionsFailed(true))
    return () => {
      alive = false
    }
  }, [mode, treatmentOptions, treatmentOptionsFailed])

  // "Agregada a tu bolsa" lasts two seconds; the cleanup also covers unmount.
  useEffect(() => {
    if (!justAdded) return
    const id = setTimeout(() => setJustAdded(false), 2000)
    return () => clearTimeout(id)
  }, [justAdded])

  const name = (i: CatalogItem) => (en ? i.name_en : i.name_es)
  const description = (i: CatalogItem) => (en ? i.description_en : i.description_es)
  const badge = (i: CatalogItem) => (en ? i.badge_en : i.badge_es)
  const money = usdWhole
  const whatsappAvailable = !!catalog?.whatsappDeliveryEnabled
  const pickupBranches = catalog?.pickupBranches ?? []
  const deliveryChoices = deliveryOptions({ whatsappAvailable, pickupOffered: pickupBranches.length > 0 })
  const todayIso = new Date().toISOString().slice(0, 10)

  // With the unified bag on, "details" hands off to the bag instead of a
  // gift-card-only Tilopay redirect — so a card can ride along with a booking.
  // The form keeps whatever was typed in the other delivery fields, so each
  // contact is saved only for the delivery method that uses it.
  // "De parte de" leaves the form only when the shop offers it.
  const fromNameField = catalog?.senderNameEnabled ? { fromName: form.fromName.trim() || undefined } : {}
  const addToBag = () => {
    if (!item && !custom) return
    if (!validateDetails()) return
    const method = form.deliveryMethod
    if (custom) {
      // A gift of treatments: the server prices the selection again at checkout
      // and refuses it if the total no longer matches what the bag shows.
      const { selection, price } = custom
      const cardName = treatmentCardName(price, en ? 'en' : 'es')
      addGiftCardToBag({
        name: cardName,
        amountCents: price.totalCents,
        itbmsCents: price.itbmsCents,
        selection,
        treatmentNames: price.names,
        recipientName: form.recipientName.trim() || undefined,
        deliveryMethod: method,
        ...contactBagFields(form),
        ...pickupBagFields(form, pickupBranches),
        message: form.message || undefined,
        ...fromNameField,
      })
      // The Spanish name, the one the server stores, so analytics keeps one name per product.
      track('giftshop_add_to_bag', { locale, meta: { item: treatmentCardName(price, 'es'), delivery: method } })
      setCustom(null)
      setBuilt(null)
      setBuilderKey((k) => k + 1)
      // The next gift starts empty, not with the linked promotion again. The tab
      // is pinned first: it was showing only because the link was pending.
      setModeChoice((m) => m ?? mode)
      setInitialPromotionId(null)
      setForm({ ...form, recipientName: '', fromName: '', recipientEmail: '', recipientPhone: '', message: '', scheduledDate: '' })
      setStep('pick')
      setJustAdded(true)
      openBag()
      return
    }
    if (!item) return
    addGiftCardToBag({
      catalogItemId: item.id,
      name: name(item),
      amountCents: (item.sale_amount_cents ?? item.amount_cents) + item.itbms_cents,
      // Worth more than it costs: the bag shows what the card is worth.
      ...(item.sale_amount_cents ? { faceValueCents: item.amount_cents } : {}),
      recipientName: form.recipientName.trim() || undefined,
      deliveryMethod: method,
      ...contactBagFields(form),
      ...pickupBagFields(form, pickupBranches),
      designSlug: item.default_design_slug ?? undefined,
      message: form.message || undefined,
      ...fromNameField,
    })
    track('giftshop_add_to_bag', { locale, meta: { item: item.name_es, delivery: method } })
    setItem(null)
    setForm({ ...form, recipientName: '', fromName: '', recipientEmail: '', recipientPhone: '', message: '', scheduledDate: '' })
    setStep('pick')
    setJustAdded(true)
    openBag()
  }

  const validateDetails = (): boolean => {
    const errs: FieldErrors = {}
    if (!form.recipientName.trim()) errs.recipientName = t('errRecipientName')
    if (form.deliveryMethod === 'email' && !EMAIL_RE.test(form.recipientEmail.trim())) errs.recipientEmail = t('errRecipientEmail')
    if (form.deliveryMethod === 'whatsapp' && !isSendableWhatsAppNumber(form.recipientPhone)) errs.recipientPhone = t('errRecipientPhone')
    if (pickupBranchError(form, pickupBranches)) errs.pickupConfigId = t('errPickupBranch')
    setFieldErrors(errs)
    return Object.keys(errs).length === 0
  }

  const continueWithTreatments = () => {
    if (!built) return
    setJustAdded(false)
    setCustom(built)
    setItem(null)
    setFieldErrors({})
    setStep('details')
    // The builder can be long; start the next step at its top on a phone.
    window.scrollTo({ top: 0 })
  }

  const chooseMode = (next: PickMode) => {
    setJustAdded(false)
    setModeChoice(next)
  }

  // Tabs move with the arrow keys, as a tablist should.
  const onModeKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const next: PickMode =
      e.key === 'Home' ? 'amount' : e.key === 'End' ? 'treatments' : mode === 'amount' ? 'treatments' : 'amount'
    chooseMode(next)
    document.getElementById(`giftshop-tab-${next}`)?.focus()
  }

  const goToPay = () => {
    if (!validateDetails()) return
    setError(null)
    setStep('pay')
  }

  const validateBuyer = (): boolean => {
    const errs: FieldErrors = {}
    if (!form.buyerName.trim()) errs.buyerName = t('errBuyerName')
    if (!EMAIL_RE.test(form.buyerEmail.trim())) errs.buyerEmail = t('errBuyerEmail')
    setFieldErrors(errs)
    return Object.keys(errs).length === 0
  }

  const pay = async () => {
    if (!item || submitting) return
    setError(null)
    if (!validateBuyer()) return
    setSubmitting(true)
    track('giftshop_checkout', { locale, meta: { item: item.id } })
    try {
      const res = await fetch('/api/giftcards/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: item.id, locale, ...form, fromName: undefined, ...fromNameField }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.url) {
        setError(data?.error || t('errCheckout'))
        setSubmitting(false)
        return
      }
      window.location.href = data.url
    } catch {
      setError(t('errCheckout'))
      setSubmitting(false)
    }
  }

  if (!catalog) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 text-gold animate-spin" />
      </div>
    )
  }

  // Shop not live yet (no Tilopay creds / disabled): keep the page useful.
  if (!catalog.shopEnabled || catalog.items.length === 0) {
    return (
      <div className="text-center py-12 bg-white rounded-2xl shadow-card px-6">
        <div className="w-14 h-14 bg-gold/15 rounded-full flex items-center justify-center mx-auto mb-4">
          <Gift className="h-7 w-7 text-gold-600" />
        </div>
        <h2 className="text-xl font-display font-semibold text-dark mb-2">
          {t('comingSoonTitle')}
        </h2>
        <p className="text-warm-gray text-sm mb-6 max-w-md mx-auto">{t('comingSoonBody')}</p>
        <WhatsAppBookingLink
          cta="giftshop_coming_soon"
          message={en ? 'Hi, I would like to buy a gift card.' : 'Hola, quiero comprar una gift card.'}
        />
      </div>
    )
  }

  const inputCls =
    'w-full border border-beige rounded-lg px-3 py-3 min-h-[44px] text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold aria-[invalid=true]:border-red-400'
  const selectCls =
    'w-24 shrink-0 border border-beige rounded-lg px-2 py-3 min-h-[44px] text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold'

  // Today's cards by amount and experiences: the whole pick step when gifts of
  // treatments are off, the first tab when they are on.
  const amountPicker = (
    <>
      {(['monetary', 'experience'] as const).map((kind) => {
        const items = catalog.items.filter((i) => i.kind === kind)
        if (items.length === 0) return null
        return (
          <div key={kind}>
            <h2 className="text-lg font-display font-semibold text-dark mb-4">
              {kind === 'monetary' ? t('monetary') : t('experiences')}
            </h2>
            <div className={`grid grid-cols-1 gap-3 ${GRID_COLUMNS[shopGridColumns(items.length)]}`}>
              {items.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => {
                    setJustAdded(false)
                    setItem(i)
                    setStep('details')
                  }}
                  className="flex flex-col overflow-hidden rounded-xl border border-beige-400 bg-white text-left shadow-card transition-all hover:border-gold hover:ring-2 hover:ring-gold focus:outline-none focus-visible:border-gold focus-visible:ring-2 focus-visible:ring-gold"
                >
                  <span className="flex items-center justify-between gap-2 px-4 pt-3 pb-2.5">
                    <span className="text-sm font-semibold text-dark">
                      {cardCaption(name(i), [i.amount_cents, i.sale_amount_cents ?? i.amount_cents])}
                    </span>
                    {badge(i) && (
                      <span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-[11px] font-medium text-gold-800">
                        {badge(i)}
                      </span>
                    )}
                  </span>
                  {i.sale_amount_cents ? (
                    // Worth more than it costs: what is paid and what the card is
                    // worth, side by side at one size, in dollars like the campaign
                    // artwork ("Compra $100, recibe $120"). Never a percentage.
                    <span className="grid flex-1 grid-cols-2 border-t border-beige-300">
                      <span className="px-4 py-3">
                        <span className="block text-xs text-warm-gray-600">{t('buys')}</span>
                        <span className="block text-2xl font-bold leading-tight text-dark">{money(i.sale_amount_cents)}</span>
                      </span>
                      <span className="bg-gold-100 px-4 py-3">
                        <span className="block text-xs text-gold-900">{t('gets')}</span>
                        <span className="block text-2xl font-bold leading-tight text-dark">{money(i.amount_cents)}</span>
                      </span>
                    </span>
                  ) : (
                    <span className="block flex-1 border-t border-beige-300 px-4 py-3 text-2xl font-bold leading-tight text-dark">
                      {money(i.amount_cents)}
                    </span>
                  )}
                  {description(i) && (
                    <span className="block border-t border-beige-300 px-4 py-2.5 text-xs text-warm-gray line-clamp-2">
                      {description(i)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </>
  )

  return (
    <div className="pb-28">
      <ShopStepHeader step={step === 'pick' ? 1 : step === 'details' ? 2 : 3} total={FEATURES.bag ? 2 : 3} />

      {/* Step 1: pick */}
      {step === 'pick' && (
        <div className="space-y-8">
          {justAdded && (
            <p role="status" className="text-sm font-medium text-dark bg-gold/15 rounded-lg px-4 py-3">
              {t('addedToBag')}
            </p>
          )}
          {treatmentsOffered && (
            <div role="tablist" aria-label={t('step1')} className="grid grid-cols-2 gap-2">
              {(
                [
                  { key: 'amount', label: t('modeAmount') },
                  { key: 'treatments', label: t('modeTreatments') },
                ] as Array<{ key: PickMode; label: string }>
              ).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  role="tab"
                  id={`giftshop-tab-${o.key}`}
                  aria-selected={mode === o.key}
                  aria-controls={`giftshop-panel-${o.key}`}
                  tabIndex={mode === o.key ? 0 : -1}
                  onClick={() => chooseMode(o.key)}
                  onKeyDown={onModeKeyDown}
                  className={`rounded-lg border px-3 py-3 min-h-[44px] text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 ${
                    mode === o.key
                      ? 'border-gold bg-gold/15 text-dark font-semibold'
                      : 'border-beige bg-white text-warm-gray hover:border-gold/60'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {treatmentsOffered ? (
            <div role="tabpanel" id="giftshop-panel-amount" aria-labelledby="giftshop-tab-amount" hidden={mode !== 'amount'} className="space-y-8">
              {amountPicker}
            </div>
          ) : (
            amountPicker
          )}
        </div>
      )}

      {/* Step 1, gift of treatments: kept mounted (only hidden) while the buyer
          is on the next step, so going back finds the selection as it was. */}
      {treatmentsOffered && (
        <div
          role="tabpanel"
          id="giftshop-panel-treatments"
          aria-labelledby="giftshop-tab-treatments"
          hidden={step !== 'pick' || mode !== 'treatments'}
          className="mt-8"
        >
          {treatmentOptions ? (
            <TreatmentCardBuilder
              key={builderKey}
              locale={en ? 'en' : 'es'}
              options={treatmentOptions}
              initialPromotionId={initialPromotionId}
              onChange={setBuilt}
            />
          ) : treatmentOptionsFailed ? (
            <div className="text-center py-12 bg-white rounded-2xl shadow-card px-6">
              <p role="alert" className="text-sm text-dark mb-4">{t('builderLoadError')}</p>
              <button
                type="button"
                onClick={() => setTreatmentOptionsFailed(false)}
                className="rounded-lg border border-beige bg-white px-5 py-3 min-h-[44px] text-sm font-semibold text-dark hover:border-gold/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/50"
              >
                {tCommon('retry')}
              </button>
            </div>
          ) : (
            <div className="flex justify-center py-16">
              <Loader2 className="h-8 w-8 text-gold animate-spin" />
            </div>
          )}
        </div>
      )}

      {/* Step 2: details */}
      {step === 'details' && (item || custom) && (
        <div className="bg-white rounded-2xl shadow-card p-6 space-y-5">
          <div>
            <p className="mb-2 text-sm font-medium text-dark">{t('previewTitle')}</p>
            <GiftPicture
              className="w-full"
              locale={en ? 'en' : 'es'}
              kind={custom || item?.kind === 'experience' ? 'certificate' : 'giftcard'}
              source={previewSource({
                recipientName: form.recipientName,
                fromName: catalog?.senderNameEnabled ? form.fromName : '',
                message: form.message,
                // An experience names its one treatment, as the server does when it issues the card (the stored name is Spanish).
                treatmentNames: custom ? custom.price.names : item?.kind === 'experience' ? [item.name_es] : null,
                amountCents: custom ? custom.price.totalCents : (item?.amount_cents ?? 0),
                printAmount: !custom,
                // A built card has no catalogue item, so the server gives it the default year.
                validityMonths: custom ? null : item?.validity_months ?? null,
                now,
                locale: en ? 'en' : 'es',
              })}
            />
          </div>
          {custom ? (
            <div>
              <p className="font-display font-semibold text-dark">{treatmentCardName(custom.price, en ? 'en' : 'es')}</p>
              <p className="mt-1 text-sm text-warm-gray break-words">{formatTreatmentNames(custom.price.names)}</p>
              <p className="mt-1 text-sm text-dark tabular-nums">
                {t('total')} <span className="font-semibold text-gold-600">{usd(custom.price.totalCents)}</span>
              </p>
            </div>
          ) : item ? (
            <p className="font-display font-semibold text-dark">
              {name(item)}
              {item.kind === 'experience' && <span className="text-gold-600"> · {money(item.sale_amount_cents ?? item.amount_cents)}</span>}
            </p>
          ) : null}
          <input type="text" name="website" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="hidden" tabIndex={-1} autoComplete="off" aria-hidden />

          <Field id="recipientName" label={t('labelRecipientName')} required error={fieldErrors.recipientName}>
            <input
              id="recipientName"
              className={inputCls}
              placeholder={t('phRecipientName')}
              value={form.recipientName}
              autoComplete="off"
              aria-invalid={!!fieldErrors.recipientName}
              aria-describedby={fieldErrors.recipientName ? 'recipientName-error' : undefined}
              onChange={(e) => setField('recipientName', e.target.value)}
            />
          </Field>

          {catalog?.senderNameEnabled && (
            <Field id="fromName" label={`${t('labelFromName')} ${t('optional')}`} hint={t('hintFromName')}>
              <input
                id="fromName"
                className={inputCls}
                maxLength={80}
                value={form.fromName}
                autoComplete="off"
                onChange={(e) => setForm({ ...form, fromName: e.target.value })}
              />
            </Field>
          )}

          <fieldset>
            <legend className="text-sm font-medium text-dark mb-2">{t('deliveryTitle')}</legend>
            <div className={`grid grid-cols-1 ${deliveryChoices.length === 4 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-2`} role="radiogroup" aria-label={t('deliveryTitle')}>
              {deliveryChoices.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={form.deliveryMethod === key}
                  onClick={() => {
                    setFieldErrors({})
                    setForm(chooseDelivery(form, key))
                  }}
                  className={`rounded-lg border px-3 py-3 min-h-[44px] text-sm transition-colors ${
                    form.deliveryMethod === key
                      ? 'border-gold bg-gold/15 text-dark font-semibold'
                      : 'border-beige bg-white text-warm-gray hover:border-gold/60'
                  }`}
                >
                  {t(DELIVERY_LABEL[key])}
                </button>
              ))}
            </div>
            <p className="text-xs text-warm-gray mt-2">
              {form.deliveryMethod === 'email' && t('deliveryEmailHint')}
              {form.deliveryMethod === 'whatsapp' && t('deliveryWhatsappHint')}
              {form.deliveryMethod === 'self' && t('deliverySelfHint')}
              {form.deliveryMethod === 'pickup' && t('deliveryPickupHint')}
            </p>
          </fieldset>

          {form.deliveryMethod === 'pickup' && (
            <Field id="pickupConfigId" label={t('labelPickupBranch')} required error={fieldErrors.pickupConfigId}>
              <select
                id="pickupConfigId"
                className={inputCls}
                value={form.pickupConfigId}
                aria-invalid={!!fieldErrors.pickupConfigId}
                aria-describedby={fieldErrors.pickupConfigId ? 'pickupConfigId-error' : undefined}
                onChange={(e) => setField('pickupConfigId', e.target.value)}
              >
                <option value="">{t('phPickupBranch')}</option>
                {pickupBranches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </Field>
          )}

          {form.deliveryMethod === 'email' && (
            <Field id="recipientEmail" label={t('labelRecipientEmail')} required error={fieldErrors.recipientEmail}>
              <input
                id="recipientEmail"
                type="email"
                inputMode="email"
                className={inputCls}
                placeholder={t('phEmail')}
                value={form.recipientEmail}
                autoComplete="off"
                aria-invalid={!!fieldErrors.recipientEmail}
                aria-describedby={fieldErrors.recipientEmail ? 'recipientEmail-error' : undefined}
                onChange={(e) => setField('recipientEmail', e.target.value)}
              />
            </Field>
          )}
          {form.deliveryMethod === 'whatsapp' && (
            <Field id="recipientPhone" label={t('labelRecipientPhone')} required error={fieldErrors.recipientPhone}>
              <PhoneInput
                id="recipientPhone"
                aria-invalid={!!fieldErrors.recipientPhone}
                aria-describedby={fieldErrors.recipientPhone ? 'recipientPhone-error' : undefined}
                value={form.recipientPhone}
                onChange={(recipientPhone) => setField('recipientPhone', recipientPhone)}
                placeholder="6612 3456"
                showIcon={false}
                inputClassName={inputCls}
                selectClassName={selectCls}
              />
            </Field>
          )}

          <Field id="message" label={`${t('labelMessage')} ${t('optional')}`}>
            <textarea id="message" className={inputCls} rows={2} maxLength={300} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          </Field>

          {form.deliveryMethod !== 'self' && form.deliveryMethod !== 'pickup' && (
            <Field id="scheduledDate" label={`${t('labelSendDate')} ${t('optional')}`} hint={t('sendDateHint')}>
              <input id="scheduledDate" className={inputCls} type="date" min={todayIso} value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
            </Field>
          )}
        </div>
      )}

      {/* Step 3: pay */}
      {step === 'pay' && item && (
        <div className="bg-white rounded-2xl shadow-card p-6 space-y-5">
          <p className="text-sm text-dark bg-beige/60 rounded-xl px-4 py-3">
            {recapLine(
              { ...form, pickupSpaName: pickupBranches.find((b) => b.id === form.pickupConfigId)?.name },
              en ? 'en' : 'es'
            )}
          </p>
          <Field id="buyerName" label={t('labelBuyerName')} required error={fieldErrors.buyerName}>
            <input
              id="buyerName"
              className={inputCls}
              autoComplete="name"
              value={form.buyerName}
              aria-invalid={!!fieldErrors.buyerName}
              aria-describedby={fieldErrors.buyerName ? 'buyerName-error' : undefined}
              onChange={(e) => setField('buyerName', e.target.value)}
            />
          </Field>
          <Field id="buyerEmail" label={t('labelBuyerEmail')} required error={fieldErrors.buyerEmail} hint={en ? 'Your receipt goes here.' : 'Aquí llega tu comprobante.'}>
            <input
              id="buyerEmail"
              type="email"
              inputMode="email"
              className={inputCls}
              autoComplete="email"
              placeholder={t('phEmail')}
              value={form.buyerEmail}
              aria-invalid={!!fieldErrors.buyerEmail}
              aria-describedby={fieldErrors.buyerEmail ? 'buyerEmail-error' : undefined}
              onChange={(e) => setField('buyerEmail', e.target.value)}
            />
          </Field>
          <Field id="buyerPhone" label={`${t('labelBuyerPhone')} ${t('optional')}`}>
            <PhoneInput
              id="buyerPhone"
              value={form.buyerPhone}
              onChange={(buyerPhone) => setForm({ ...form, buyerPhone })}
              placeholder="6612 3456"
              showIcon={false}
              inputClassName={inputCls}
              selectClassName={selectCls}
            />
          </Field>

          <div className="bg-beige/60 rounded-xl p-4 text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-warm-gray">{name(item)}</span>
              <span>{money(item.sale_amount_cents ?? item.amount_cents)}</span>
            </div>
            {item.sale_amount_cents ? (
              <div className="flex justify-between text-warm-gray">
                <span>{t('value')}</span>
                <span>{money(item.amount_cents)}</span>
              </div>
            ) : null}
            {item.itbms_cents > 0 && (
              <div className="flex justify-between text-warm-gray">
                <span>ITBMS (7%)</span>
                <span>{money(item.itbms_cents)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-dark border-t border-beige pt-1">
              <span>Total</span>
              <span>{money((item.sale_amount_cents ?? item.amount_cents) + item.itbms_cents)}</span>
            </div>
          </div>

          {error && <p className="text-red-600 text-sm">{error}</p>}
          <p className="text-xs text-warm-gray text-center">{t('payNote')}</p>
        </div>
      )}

      {step === 'pick' && mode === 'treatments' && (
        <ShopBottomBar
          onNext={continueWithTreatments}
          disabled={!built}
          // The total rides on the button so it stays in view on a phone.
          nextLabel={built ? `${t('continue')} · ${usd(built.price.totalCents)}` : t('continue')}
        />
      )}
      {step === 'details' && (item || custom) && (
        <ShopBottomBar
          onBack={() => { setFieldErrors({}); setCustom(null); setStep('pick') }}
          backLabel={t('back')}
          onNext={FEATURES.bag ? addToBag : goToPay}
          nextLabel={FEATURES.bag ? t('addToBag') : t('continue')}
        />
      )}
      {step === 'pay' && item && (
        <ShopBottomBar
          onBack={() => { setFieldErrors({}); setStep('details') }}
          backLabel={t('back')}
          onNext={pay}
          nextLabel={t('payCta')}
          loading={submitting}
        />
      )}
    </div>
  )
}
