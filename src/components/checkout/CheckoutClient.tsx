'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Calendar, Gift, Loader2, ShoppingBag, Tag, X } from 'lucide-react'
import { bagDisplayTotals, useBagStore, type BagSession } from '@/lib/bag/store'
import { sessionPrice, sessionServices } from '@/lib/bag/appointmentPrice'
import { checkoutOrderBody } from '@/lib/bag/checkoutPayload'
import { track } from '@/lib/track'
import { FEATURES, GIFT_SHOP_PATH } from '@/lib/nav'
import { readBuyerDraft, writeBuyerDraft } from '@/lib/bag/buyerDraft'
import { PhoneInput } from '@/components/shared/PhoneInput'
import { usd as money, usdWhole } from '@/lib/money'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import { codeBoxFor } from '@/lib/orders/promo'
import { SignIn } from '@/components/signin/SignIn'
import { MarketingOptIn } from '@/components/consent/MarketingOptIn'
import { bagWording, choicesFor } from '@/lib/bookingPanel/bagWording'
import { checkoutTotals, payButtonLabel, type PayChoice } from '@/lib/bookingPanel/checkoutTotals'
import { appointmentClock, appointmentIsPast, fromBagSession } from '@/lib/bookingPanel/toBagSession'
import { slotLostFor } from '@/lib/bookingPanel/slotLost'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { BOOKED_KEY, firstName } from '@/lib/bookingPanel/afterReserve'
import { companionNameOk } from '@/lib/booking/couples'
import { PaymentChoice } from './PaymentChoice'
import { AppointmentLine } from './AppointmentLine'
import { BookedSummary } from './BookedSummary'
import { usePayAtSpa } from './usePayAtSpa'
import { OfferCodeChip } from './OfferCodeChip'

interface CheckoutConfig {
  enabled: boolean
  onlineDiscountActive: boolean
  onlineDiscountPercent: number
  servicesEnabled?: boolean
  allowPayAtSpa?: boolean
  peakPrepayRequired?: boolean
  peakDays?: number[]
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const currentTime = () => new Date()

interface AppliedGc {
  barcode: string
  balanceCents: number
}

/**
 * Unified checkout: one page, two lanes.
 *  - Bags with services require the verified Mindbody client (the widget's
 *    auth step already ran — we read /api/portal/client-id like ConfirmStep).
 *  - Gift-card-only bags check out as guests.
 * Payment is prepay here (Tilopay authorize → book → capture). With the
 * booking panel on, a bag holding an appointment signs in here (SignIn) and
 * chooses: pay online now (the same path) or at the spa (usePayAtSpa books it
 * through /api/checkout/reserve; gift cards beside it are then paid alone).
 */
export function CheckoutClient({ locale }: { locale: string }) {
  const en = locale === 'en'
  const tShop = useTranslations('giftShop')
  const { session, giftCards, clearBag, clearSession } = useBagStore()
  const [mounted, setMounted] = useState(false)
  const [config, setConfig] = useState<CheckoutConfig | null>(null)
  const [clientId, setClientId] = useState<number | null>(null)
  const [clientChecked, setClientChecked] = useState(false)
  // Booking panel: the name SignIn gave (R9), the payment choice, the clock for a time that has passed.
  const [clientName, setClientName] = useState<string | null>(null)
  const [payChoice, setPayChoice] = useState<PayChoice | null>(null)
  const [now, setNow] = useState(currentTime)
  // A couples appointment: the companion's name, in this page's memory only
  // (never the bag, a log or analytics); the booker's first name for the
  // confirmation ("Juan y María").
  const [companionName, setCompanionName] = useState('')
  const [companionError, setCompanionError] = useState<string | null>(null)
  const companionRef = useRef<HTMLInputElement>(null)
  const [clientFirstName, setClientFirstName] = useState<string | null>(null)

  const [buyerName, setBuyerName] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [buyerPhone, setBuyerPhone] = useState('')
  const [marketingOptIn, setMarketingOptIn] = useState(false)

  const [gcInput, setGcInput] = useState('')
  const [gcLoading, setGcLoading] = useState(false)
  const [appliedGcs, setAppliedGcs] = useState<AppliedGc[]>([])
  const [gcError, setGcError] = useState<string | null>(null)

  const [promoOpen, setPromoOpen] = useState(false)
  const [promoInput, setPromoInput] = useState('')
  const [promo, setPromo] = useState<{ code: string; discountCents: number } | null>(null)
  const [promoError, setPromoError] = useState<string | null>(null)
  const [promoLoading, setPromoLoading] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The appointment whose time was just taken (slotLostFor). */
  const [lostOn, setLostOn] = useState<BagSession | null>(null)

  useEffect(() => setMounted(true), [])

  // Buyer details survive the trip to Tilopay and back: a declined card returns
  // here through "Intentar de nuevo" and must not ask for everything again.
  const [buyerRestored, setBuyerRestored] = useState(false)
  useEffect(() => {
    if (!mounted || buyerRestored) return
    const draft = readBuyerDraft()
    if (draft) {
      setBuyerName(prev => prev || draft.name)
      setBuyerEmail(prev => prev || draft.email)
      setBuyerPhone(prev => prev || draft.phone)
      if (draft.marketingOptIn) setMarketingOptIn(true)
    }
    setBuyerRestored(true)
  }, [mounted, buyerRestored])
  useEffect(() => {
    if (!buyerRestored) return // never overwrite the draft with the empty first render
    writeBuyerDraft({ name: buyerName, email: buyerEmail, phone: buyerPhone, marketingOptIn })
  }, [buyerRestored, buyerName, buyerEmail, buyerPhone, marketingOptIn])

  // Funnel top for the checkout step. Fired once the bag is hydrated so the
  // item counts are real (mount alone would report an empty bag).
  const [startTracked, setStartTracked] = useState(false)
  useEffect(() => {
    if (!mounted || startTracked) return
    // Every treatment of the appointment: a couple's two count as two.
    const services = session ? sessionServices(session).length : 0
    if (services + giftCards.length === 0) return
    setStartTracked(true)
    track('checkout_start', {
      locale,
      locationId: session?.locationId,
      meta: {
        services,
        giftCards: giftCards.length,
        valueCents: bagDisplayTotals({ session, giftCards }).totalCents,
        ...(session?.couples ? { mode: 'couples' } : {}),
      },
    })
  }, [mounted, startTracked, session, giftCards, locale])

  // Auto-apply a campaign code captured by /reservar?promo=CODE
  useEffect(() => {
    if (!mounted || promo) return
    try {
      const stored = sessionStorage.getItem('mimosa-promo')
      if (stored) {
        setPromoInput(stored)
        setPromoOpen(true)
      }
    } catch {
      // storage unavailable — nothing to restore
    }
  }, [mounted, promo])

  useEffect(() => {
    fetch('/api/checkout/config')
      .then(r => r.json())
      .then(setConfig)
      .catch(() => setConfig({ enabled: false, onlineDiscountActive: false, onlineDiscountPercent: 0, servicesEnabled: false }))
  }, [])

  const hasServices = !!session && session.services.length > 0
  // The booking panel's checkout: sign-in here, then pay online or at the spa.
  const panel = FEATURES.bookingPanel && hasServices
  // Services switched off: today a booking must leave the bag; with the panel it is paid at the spa.
  const staleSession = !panel && !!session && !!config && !config.servicesEnabled
  // The clock for a time that has passed runs only on the panel's checkout.
  useEffect(() => appointmentClock(panel, () => setNow(new Date())), [panel])

  // booking_step_auth once the appointment's client is known here: signed in on
  // this page, or already (the panel's step 3, an open session). The panel
  // leaves this event to checkout so the funnel counts it once.
  const authTracked = useRef(false)
  const couplesBag = !!session?.couples
  const trackAuth = useCallback(
    (via: 'checkout' | 'session') => {
      if (authTracked.current) return
      authTracked.current = true
      track('booking_step_auth', {
        locale,
        locationId: session?.locationId,
        meta: { via, ...(couplesBag ? { mode: 'couples' } : {}) },
      })
    },
    [locale, session?.locationId, couplesBag]
  )

  // Auto-apply the gift card the recipient arrived with (/reservar?gc=SERIAL)
  const [gcAutoTried, setGcAutoTried] = useState(false)
  useEffect(() => {
    if (!mounted || gcAutoTried || !hasServices || appliedGcs.length > 0) return
    let stored: string | null = null
    try {
      stored = sessionStorage.getItem('mimosa-gc')
    } catch {
      stored = null
    }
    if (!stored) return
    setGcAutoTried(true)
    fetch('/api/checkout/gc-balance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: stored }),
    })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j?.balanceCents > 0) {
          setAppliedGcs(prev =>
            prev.some(g => g.barcode === j.barcode)
              ? prev
              : [...prev, { barcode: j.barcode, balanceCents: j.balanceCents }]
          )
        }
      })
      .catch(() => {})
  }, [mounted, gcAutoTried, hasServices, appliedGcs.length])


  useEffect(() => {
    if (!mounted) return
    if (!hasServices) {
      setClientChecked(true)
      return
    }
    fetch('/api/portal/client-id')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const id = d?.clientId ?? d?.mindbodyClientId ?? null
        const known = typeof id === 'number' ? id : id ? Number(id) : null
        setClientId(known)
        if (known && panel) trackAuth('session')
      })
      .catch(() => setClientId(null))
      .finally(() => setClientChecked(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once per bag kind, as before the panel
  }, [mounted, hasServices])

  const onSignedIn = useCallback(
    (id: number, name?: string) => {
      setClientId(id)
      setClientName(name ?? null)
      setError(null)
      trackAuth('checkout')
    },
    [trackAuth]
  )

  // Prefill buyer fields for signed-in clients.
  useEffect(() => {
    if (!clientId) return
    fetch(`/api/portal/profile?clientId=${clientId}`)
      .then(r => (r.ok ? r.json() : null))
      .then(p => {
        // The endpoint wraps the record: { client: {...} }. Reading the fields
        // off the top level silently prefills nothing.
        const c = p?.client ?? p
        if (!c) return
        const first = c.FirstName ?? c.firstName ?? ''
        const last = c.LastName ?? c.lastName ?? ''
        if (first || last) setBuyerName(prev => prev || `${first} ${last}`.trim())
        setClientFirstName(firstName(String(first)) ?? null)
        const email = c.Email ?? c.email
        if (email) setBuyerEmail(prev => prev || String(email))
        const phone = c.MobilePhone ?? c.mobilePhone ?? c.phone
        if (phone) setBuyerPhone(prev => prev || String(phone).replace(/\D/g, ''))
      })
      .catch(() => {})
  }, [clientId])

  const totals = bagDisplayTotals({ session, giftCards })
  // The appointment's lines: a promotion as one line at its price, the rest each at its own.
  const priced = session ? sessionPrice(session) : null

  // Booking panel: the choices the rules allow for this appointment, and the one taken.
  const choices = useMemo(() => (panel && session && config ? choicesFor(session, config) : null), [panel, session, config])
  const wording = bagWording({ choices, giftCards: giftCards.length }, en)
  const choice: PayChoice | null = choices
    ? payChoice && choices[payChoice]
      ? payChoice
      : choices.preselected
    : null

  // Display-side totals follow the choice: online (and today's checkout) as the
  // server charges, a code winning over the online discount; at the spa only
  // the gift cards (checkoutTotals).
  const shown = checkoutTotals({
    choice,
    servicesNetCents: totals.servicesNetCents,
    itbmsCents: totals.itbmsCents,
    giftCardsCents: totals.giftCardsCents,
    promoDiscountCents: promo?.discountCents ?? null,
    onlineDiscountPercent: config?.onlineDiscountActive ? config.onlineDiscountPercent : 0,
    giftCardBalanceCents: appliedGcs.reduce((s, g) => s + g.balanceCents, 0),
  })
  const discountCents = shown.discountCents
  const gcTenderCents = shown.gcTenderCents
  const cardDueCents = shown.dueCents

  const promoItemsPayload = useMemo(
    () => [
      ...(session ? sessionServices(session) : []).map(s => ({
        itemType: 'service' as const,
        unitPriceCents: Math.round(s.priceCents * 1.07),
        sessionTypeId: s.sessionTypeId,
      })),
      ...giftCards.map(g => ({
        itemType: 'gift_card' as const,
        unitPriceCents: g.amountCents,
        ...(g.faceValueCents ? { faceValueCents: g.faceValueCents } : {}),
        ...(g.selection ? { treatments: true } : {}),
      })),
    ],
    [session, giftCards]
  )

  // No discount code takes anything off a gift card (takesNoDiscountCode says
  // why), so a bag holding nothing else has no use for the code box.
  const codeBox = codeBoxFor({ services: session ? sessionServices(session).length : 0, giftCards: giftCards.length })

  const applyPromo = useCallback(async () => {
    const code = promoInput.trim()
    if (!code) return
    setPromoLoading(true)
    setPromoError(null)
    try {
      const res = await fetch('/api/checkout/validate-promo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          items: promoItemsPayload,
          customerKey: clientId ? String(clientId) : buyerEmail || undefined,
        }),
      })
      const json = await res.json()
      if (json.ok) {
        setPromo({ code: json.code, discountCents: json.discountCents })
      } else {
        const reasons: Record<string, { es: string; en: string }> = {
          not_found: { es: 'Código no válido', en: 'Invalid code' },
          inactive: { es: 'Código no válido', en: 'Invalid code' },
          not_started: { es: 'Este código aún no está activo', en: 'This code is not active yet' },
          expired: { es: 'Este código ya venció', en: 'This code has expired' },
          exhausted: { es: 'Este código ya alcanzó su límite de usos', en: 'This code has reached its usage limit' },
          customer_limit: { es: 'Ya usaste este código', en: 'You already used this code' },
          below_minimum: { es: 'Tu compra no alcanza el mínimo para este código', en: 'Your order does not reach the minimum for this code' },
          no_eligible_items: { es: 'Este código no aplica a los artículos de tu bolsa', en: 'This code does not apply to the items in your bag' },
        }
        const r = reasons[json.rejection] ?? reasons.not_found
        setPromoError(en ? r.en : r.es)
      }
    } catch {
      setPromoError(en ? 'Could not validate the code' : 'No pudimos validar el código')
    } finally {
      setPromoLoading(false)
    }
  }, [promoInput, promoItemsPayload, clientId, buyerEmail, en])

  const applyGiftCard = useCallback(async () => {
    const barcode = gcInput.trim().toUpperCase()
    if (!barcode) return
    if (appliedGcs.some(g => g.barcode === barcode)) {
      setGcError(en ? 'That card is already applied' : 'Esa tarjeta ya está aplicada')
      return
    }
    if (!hasServices) {
      setGcError(
        en
          ? 'Gift cards can pay for services, not for buying new gift cards.'
          : 'Las gift cards pagan servicios, no la compra de nuevas gift cards.'
      )
      return
    }
    setGcLoading(true)
    setGcError(null)
    try {
      const res = await fetch('/api/checkout/gc-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode }),
      })
      const json = await res.json()
      if (!res.ok) {
        setGcError(json.error ?? (en ? 'Card not found' : 'Tarjeta no encontrada'))
      } else if (json.balanceCents <= 0) {
        setGcError(en ? 'That card has no remaining balance' : 'Esa tarjeta no tiene saldo disponible')
      } else {
        setAppliedGcs(prev => [...prev, { barcode: json.barcode, balanceCents: json.balanceCents }])
        setGcInput('')
      }
    } catch {
      setGcError(en ? 'Could not check the balance' : 'No pudimos consultar el saldo')
    } finally {
      setGcLoading(false)
    }
  }, [gcInput, appliedGcs, hasServices, en])

  // `giftCardsOnly`: the appointment was just booked to be paid at the spa, so
  // only the gift cards are paid — no appointment, and so (checkoutOrderBody)
  // no code (none applies to a gift card) and no gift card paying for treatments.
  const submit = useCallback(async (opts?: { giftCardsOnly?: boolean }) => {
    const giftCardsOnly = !!opts?.giftCardsOnly
    const orderSession = giftCardsOnly ? null : session
    setError(null)
    setLostOn(null)
    if (!buyerName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) {
      setError(en ? 'Enter your name and a valid email.' : 'Ingresa tu nombre y un correo válido.')
      return
    }
    if (orderSession) {
      // This order books its own appointment: an earlier pay-at-the-spa booking
      // must not show on its thank-you page. (Gift cards alone keep it: they may
      // be the retry of the cards that went beside that booking.)
      try {
        sessionStorage.removeItem(BOOKED_KEY)
      } catch {
        // storage unavailable — nothing stored either
      }
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          checkoutOrderBody({
            locale,
            session: orderSession,
            clientId,
            buyer: { name: buyerName, email: buyerEmail, phone: buyerPhone, marketingOptIn },
            giftCards,
            redemptions: appliedGcs.map(g => g.barcode),
            promoCode: promo?.code,
          })
        ),
      })
      const json = await res.json()
      if (res.status === 409 && json.timeUnavailable) {
        setLostOn(orderSession)
        return
      }
      if (!res.ok) {
        setError(json.error ?? (en ? 'Something went wrong.' : 'Algo salió mal.'))
        return
      }
      if (json.paid && json.redirect) {
        clearBag()
        window.location.href = json.redirect
        return
      }
      if (json.url) {
        // Bag survives until the gracias page confirms — an abandoned Tilopay
        // tab shouldn't empty it.
        window.location.href = json.url
        return
      }
      setError(en ? 'Unexpected response.' : 'Respuesta inesperada.')
    } catch {
      setError(en ? 'Connection error. Try again.' : 'Error de conexión. Intenta de nuevo.')
    } finally {
      setSubmitting(false)
    }
  }, [buyerName, buyerEmail, buyerPhone, marketingOptIn, session, giftCards, appliedGcs, promo, clientId, locale, clearBag, en])

  const payAtSpa = usePayAtSpa({
    locale,
    onSignInNeeded: () => setClientId(null),
    onSlotLost: lost => setLostOn(lost),
    onMustPayOnline: () => {
      if (choices?.online) setPayChoice('online')
    },
    onError: setError,
    // The route refused the companion's name: the error goes under the field.
    onCompanionNameError: message => {
      setCompanionError(message)
      companionRef.current?.focus()
    },
    // Booked: a code or gift card balance applied for paying online has nothing
    // left to pay (they never apply to the gift cards still in the bag).
    onBooked: () => {
      setPromo(null)
      setPromoInput('')
      setPromoError(null)
      setAppliedGcs([])
      setGcError(null)
    },
    payGiftCards: () => submit({ giftCardsOnly: true }),
  })

  // The lost flag belongs to the appointment write it was raised on (slotLostFor):
  // the panel writing the appointment again, even identical, clears it. Its
  // error goes with it.
  const slotLost = slotLostFor(lostOn, session)
  const [seenSession, setSeenSession] = useState(session)
  if (seenSession !== session) {
    setSeenSession(session)
    setError(null)
  }

  const appointmentProblem = panel && session ? (slotLost ? 'lost' : appointmentIsPast(session, now) ? 'past' : null) : null
  const needsNewTime = appointmentProblem !== null

  // "Elige otra hora": the panel at step 4 on this appointment, no time chosen.
  // Its "Agregar a la bolsa" replaces the bag appointment (entry 'bag').
  const chooseAnotherTime = () => {
    if (!session) return
    const { choice: resumed, date } = fromBagSession(session)
    useBookingPanel.getState().open({ resume: { choice: resumed, date }, entry: 'bag' })
  }

  const pay = () => {
    if (choice !== 'spa') {
      void submit()
      return
    }
    // A couples appointment needs the companion's name: checked here, nothing sent without it.
    let companion: string | null = null
    if (session?.couples) {
      companion = companionNameOk(companionName)
      if (!companion) {
        setCompanionError(en ? "Enter your companion's name" : 'Escribe el nombre de tu acompañante')
        companionRef.current?.focus()
        return
      }
      setCompanionError(null)
    }
    // The cards are paid right after booking: their buyer details are checked first.
    if (giftCards.length > 0 && (!buyerName.trim() || !EMAIL_RE.test(buyerEmail))) {
      setError(en ? 'Enter your name and a valid email.' : 'Ingresa tu nombre y un correo válido.')
      return
    }
    if (companion) {
      void payAtSpa.reserve({ companionName: companion, bookerName: clientFirstName ?? firstName(clientName) })
      return
    }
    void payAtSpa.reserve()
  }

  // The title follows the appointment's payment: "Reservar" when it is paid at the spa (bagWording).
  const framed = (node: React.ReactNode) => (
    <>
      <h1 className="mb-8 text-center text-3xl font-display font-semibold text-dark">{wording.title}</h1>
      {node}
    </>
  )

  if (!mounted || !config || payAtSpa.leaving || (panel && !clientChecked)) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-gold" />
      </div>
    )
  }

  // Online payment off: a bag with an appointment still goes on (pay at the spa),
  // and so does the page that just booked one (its confirmation stays in view).
  if (!config.enabled && !panel && !payAtSpa.booked) {
    return framed(
      <EmptyState
        icon={<ShoppingBag className="h-10 w-10 text-gray-300" />}
        title={en ? 'Online payment is not available yet' : 'El pago en línea no está disponible todavía'}
        cta={
          config.servicesEnabled ? (
            <Link href={`/${locale}/reservar`} className="btn-primary">{en ? 'Book now' : 'Reservar'}</Link>
          ) : (
            <Link href={`/${locale}${GIFT_SHOP_PATH}`} className="btn-primary">{en ? 'Buy a gift card' : 'Comprar una gift card'}</Link>
          )
        }
      />
    )
  }

  const count = (session ? sessionServices(session).length : 0) + giftCards.length
  if (count === 0) {
    return framed(
      <EmptyState
        icon={<ShoppingBag className="h-10 w-10 text-gray-300" />}
        title={en ? 'Your bag is empty' : 'Tu bolsa está vacía'}
        cta={
          <div className="flex flex-col items-center gap-3">
            <Link href={`/${locale}${GIFT_SHOP_PATH}`} className="btn-primary">{en ? 'Buy a gift card' : 'Comprar una gift card'}</Link>
            {config.servicesEnabled && (
              <Link href={`/${locale}/reservar`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-gold-700 hover:underline">
                {en ? 'Book a service' : 'Reservar un servicio'}
              </Link>
            )}
          </div>
        }
      />
    )
  }

  // The appointment is booked for the signed-in client: sign in here (WhatsApp
  // first). Also shown again when the reserve route finds the session gone.
  if (panel && clientChecked && !clientId) {
    return framed(
      <div className="mx-auto max-w-md rounded-2xl bg-white p-6 shadow-card">
        <SignIn
          locale={locale}
          subtitle={[
            en
              ? 'We’ll send you a code on WhatsApp to put the appointment in your name.'
              : 'Te enviamos un código por WhatsApp para dejar la cita a tu nombre.',
            wording.note,
          ]
            .filter(Boolean)
            .join(' ')}
          onSignedIn={onSignedIn}
        />
      </div>
    )
  }

  if (hasServices && clientChecked && !clientId) {
    return framed(
      <EmptyState
        icon={<Calendar className="h-10 w-10 text-gray-300" />}
        title={en ? 'Verify your account to continue' : 'Verifica tu cuenta para continuar'}
        subtitle={
          en
            ? 'Your booking needs a verified account. Continue in the booking flow — your selections are saved.'
            : 'Tu reserva necesita una cuenta verificada. Continúa en el flujo de reserva — tus selecciones están guardadas.'
        }
        cta={<Link href={`/${locale}/reservar`} className="btn-primary">{en ? 'Continue' : 'Continuar'}</Link>}
      />
    )
  }

  return framed(
    <div className="mx-auto grid max-w-4xl gap-8 lg:grid-cols-[1fr_360px]">
      {/* Left: identity + payment options */}
      <div className="space-y-6">
        {/* Booked at the spa, and the gift cards beside it did not go through: the appointment stays. */}
        {payAtSpa.booked && (
          <div className="rounded-2xl bg-white px-6 pt-6 shadow-card">
            <BookedSummary locale={locale} record={payAtSpa.booked} />
          </div>
        )}
        <section className="rounded-2xl bg-white p-6 shadow-card">
          {staleSession && (
            <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-dark" role="alert">
              <p>
                {en
                  ? 'Services are not available for online payment yet. Remove the booking from your bag to continue.'
                  : 'Los servicios no están disponibles para pago en línea todavía. Quita la reserva de tu bolsa para continuar.'}
              </p>
              <button
                type="button"
                onClick={clearSession}
                className="mt-3 min-h-[44px] rounded-lg border border-dark px-4 text-sm font-semibold"
              >
                {en ? 'Remove booking' : 'Quitar reserva'}
              </button>
            </div>
          )}
          <h2 className="mb-4 text-lg font-display font-semibold text-dark">
            {en ? 'Your details' : 'Tus datos'}
          </h2>
          <div className="space-y-3">
            <input
              className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-dark focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold"
              placeholder={en ? 'Full name' : 'Nombre completo'}
              value={buyerName}
              onChange={e => setBuyerName(e.target.value)}
              autoComplete="name"
            />
            <input
              className="min-h-[44px] w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-dark focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold"
              placeholder={en ? 'Email' : 'Correo electrónico'}
              aria-label={en ? 'Email' : 'Correo electrónico'}
              aria-describedby={giftCards.length > 0 ? 'buyer-email-hint' : undefined}
              type="email"
              value={buyerEmail}
              onChange={e => setBuyerEmail(e.target.value)}
              autoComplete="email"
            />
            {giftCards.length > 0 && (
              <p id="buyer-email-hint" className="-mt-1 text-xs text-warm-gray">
                {en ? 'Your receipt and the gift cards go here' : 'Aquí llegan tu comprobante y las gift cards'}
              </p>
            )}
            <div>
              <label htmlFor="buyer-phone" className="mb-1 block text-xs font-medium text-dark">
                {en ? 'WhatsApp (optional)' : 'WhatsApp (opcional)'}
              </label>
              <PhoneInput id="buyer-phone" value={buyerPhone} onChange={setBuyerPhone} />
            </div>
            <label className="flex items-start gap-2 text-xs text-warm-gray">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={marketingOptIn}
                onChange={e => setMarketingOptIn(e.target.checked)}
              />
              {en
                ? 'You can message me on WhatsApp about my order and offers.'
                : 'Pueden escribirme por WhatsApp sobre mi pedido y ofertas.'}
            </label>
          </div>
        </section>

        {choices && choice && (
          <PaymentChoice
            locale={locale}
            choices={choices}
            selected={choice}
            onSelect={setPayChoice}
            peakDays={config.peakDays ?? [5, 6, 0]}
            onlineDiscountPercent={config.onlineDiscountActive && !promo ? config.onlineDiscountPercent : 0}
            giftCards={{ count: giftCards.length, cents: totals.giftCardsCents }}
            bookingAs={clientName}
            locationId={session?.locationId}
            couples={couplesBag}
            disabled={submitting || payAtSpa.reserving}
          />
        )}

        {/* Gift card balances and codes pay online: not when the appointment is paid at the spa. */}
        {hasServices && choice !== 'spa' && (
          <section className="rounded-2xl bg-white p-6 shadow-card">
            <h2 className="mb-1 flex items-center gap-2 text-lg font-display font-semibold text-dark">
              <Gift className="h-5 w-5 text-gold" />
              {en ? 'Pay with a gift card' : 'Paga con una gift card'}
            </h2>
            <p className="mb-3 text-xs text-warm-gray">
              {en
                ? 'Enter the card number — the balance applies to your services.'
                : 'Ingresa el número de la tarjeta — el saldo se aplica a tus servicios.'}
            </p>
            <div className="flex gap-2">
              <input
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-dark focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold"
                placeholder={en ? 'Card number' : 'Número de tarjeta'}
                value={gcInput}
                onChange={e => setGcInput(e.target.value)}
              />
              <button
                onClick={applyGiftCard}
                disabled={gcLoading || !gcInput.trim()}
                className="rounded-lg bg-dark px-4 py-2 text-sm font-semibold text-cream disabled:opacity-50"
              >
                {gcLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : en ? 'Apply' : 'Aplicar'}
              </button>
            </div>
            {gcError && <p className="mt-2 text-xs text-red-600">{gcError}</p>}
            {appliedGcs.map(g => (
              <div key={g.barcode} className="mt-2 flex items-center justify-between rounded-lg bg-beige/60 px-3 py-2 text-sm">
                <span className="font-mono">{g.barcode}</span>
                <span className="flex items-center gap-2">
                  {en ? 'Balance' : 'Saldo'} {money(g.balanceCents)}
                  <button
                    onClick={() => setAppliedGcs(prev => prev.filter(x => x.barcode !== g.barcode))}
                    className="text-gray-400 hover:text-red-600"
                    aria-label={en ? 'Remove card' : 'Quitar tarjeta'}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </span>
              </div>
            ))}
          </section>
        )}

        {(codeBox.shown || promo) && choice !== 'spa' && (
        <section className="rounded-2xl bg-white p-6 shadow-card">
          {!promoOpen && !promo ? (
            <button
              onClick={() => setPromoOpen(true)}
              className="flex items-center gap-2 text-sm font-medium text-gold-700 hover:underline"
            >
              <Tag className="h-4 w-4" />
              {en ? 'Have a discount code?' : '¿Tienes un código de descuento?'}
            </button>
          ) : promo ? (
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 font-medium text-dark">
                <Tag className="h-4 w-4 text-gold" />
                {promo.code}
              </span>
              <span className="flex items-center gap-2">
                −{money(promo.discountCents)}
                <button
                  onClick={() => { setPromo(null); setPromoInput('') }}
                  className="text-gray-400 hover:text-red-600"
                  aria-label={en ? 'Remove code' : 'Quitar código'}
                >
                  <X className="h-4 w-4" />
                </button>
              </span>
            </div>
          ) : (
            <div>
              <div className="flex gap-2">
                <input
                  className="flex-1 rounded-lg border border-gray-300 px-4 py-2.5 text-sm uppercase text-dark focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold"
                  placeholder={en ? 'Code' : 'Código'}
                  value={promoInput}
                  onChange={e => setPromoInput(e.target.value.toUpperCase())}
                  onKeyDown={e => e.key === 'Enter' && applyPromo()}
                />
                <button
                  onClick={applyPromo}
                  disabled={promoLoading || !promoInput.trim()}
                  className="rounded-lg bg-dark px-4 py-2 text-sm font-semibold text-cream disabled:opacity-50"
                >
                  {promoLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : en ? 'Apply' : 'Aplicar'}
                </button>
              </div>
              {promoError && <p className="mt-2 text-xs text-red-600">{promoError}</p>}
            </div>
          )}
        </section>
        )}
        {codeBox.giftCardNote && choice !== 'spa' && (
          <p className="px-2 text-xs text-gray-500">{tShop('noCodeOnGiftCards')}</p>
        )}
      </div>

      {/* Right: order summary + pay */}
      <aside className="h-fit rounded-2xl bg-white p-6 shadow-card lg:sticky lg:top-24">
        <h2 className="mb-4 text-lg font-display font-semibold text-dark">
          {!hasServices && giftCards.length > 0
            ? en ? 'Your gift cards' : 'Tus gift cards'
            : en ? 'Summary' : 'Resumen'}
        </h2>
        {panel && session && (
          <AppointmentLine
            locale={locale}
            session={session}
            problem={appointmentProblem}
            onChooseTime={chooseAnotherTime}
          />
        )}
        {/* A couples appointment: the companion's name, required; its error shows on pressing the button, not while typing. */}
        {panel && session?.couples && (
          <div className="mb-4">
            <label htmlFor="companion-name" className="mb-1 block text-xs font-medium text-dark">
              {en ? "Your companion's name" : 'Nombre de tu acompañante'}
            </label>
            <input
              id="companion-name"
              ref={companionRef}
              className="min-h-[44px] w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-dark focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold"
              placeholder={en ? 'E.g. María' : 'Ej. María'}
              value={companionName}
              onChange={e => {
                setCompanionName(e.target.value)
                if (companionError) setCompanionError(null)
              }}
              maxLength={60}
              autoComplete="off"
              aria-required="true"
              aria-invalid={companionError ? true : undefined}
              aria-describedby={companionError ? 'companion-name-error' : undefined}
            />
            {companionError && (
              <p id="companion-name-error" role="alert" className="mt-1 text-xs text-red-600">
                {companionError}
              </p>
            )}
          </div>
        )}
        <dl className="space-y-2 text-sm">
          {priced?.promotion && (
            <div className="flex justify-between gap-3 text-warm-gray">
              <dt>
                {priced.promotion.name}
                {priced.promotion.included.map((name, i) => (
                  <span key={i} className="block pl-3 text-xs text-gray-500">{name}</span>
                ))}
              </dt>
              <dd className="shrink-0">{money(priced.promotion.priceCents)}</dd>
            </div>
          )}
          {priced?.items.map((s, i) => (
            <div key={i} className="flex justify-between text-warm-gray">
              <dt>{s.name}</dt>
              <dd>{money(s.priceCents)}</dd>
            </div>
          ))}
          {totals.itbmsCents > 0 && (
            <div className="flex justify-between text-warm-gray">
              <dt>ITBMS (7%)</dt>
              <dd>{money(totals.itbmsCents)}</dd>
            </div>
          )}
          {shown.atSpaCents > 0 && (
            <div className="flex justify-between text-xs text-warm-gray">
              <dt>{en ? 'Paid at the spa on the day of your visit' : 'Se paga en el spa el día de tu visita'}</dt>
              <dd className="shrink-0">{money(shown.atSpaCents)}</dd>
            </div>
          )}
          {giftCards.map(g => (
            <div key={g.key} className="flex justify-between gap-3 text-warm-gray">
              <dt>
                {g.name}
                {g.faceValueCents && g.faceValueCents > g.amountCents ? (
                  // "Compra 1,000, recibe 1,350": the buyer sees what the card is worth before paying.
                  <span className="text-rose-700"> · {en ? 'get' : 'recibe'} {usdWhole(g.faceValueCents)}</span>
                ) : null}
                {g.treatmentNames?.length ? (
                  <span className="block text-xs text-gray-500">{formatTreatmentNames(g.treatmentNames)}</span>
                ) : null}
              </dt>
              <dd className="shrink-0 text-right">
                {money(g.amountCents)}
                {g.itbmsCents ? <span className="block text-xs text-gray-500">{tShop('itbmsIncluded')}</span> : null}
              </dd>
            </div>
          ))}
          {discountCents > 0 && (
            <div className="flex justify-between font-medium text-green-700">
              <dt>
                {promo
                  ? promo.code
                  : en
                    ? `Online discount (${config.onlineDiscountPercent}%)`
                    : `Descuento online (${config.onlineDiscountPercent}%)`}
              </dt>
              <dd>−{money(discountCents)}</dd>
            </div>
          )}
          {gcTenderCents > 0 && (
            <div className="flex justify-between font-medium text-green-700">
              <dt>{en ? 'Gift card' : 'Gift card'}</dt>
              <dd>−{money(gcTenderCents)}</dd>
            </div>
          )}
          <div className="flex justify-between border-t border-gray-200 pt-3 text-base font-bold text-dark">
            <dt>{en ? 'To pay now' : 'A pagar ahora'}</dt>
            <dd>{money(cardDueCents)}</dd>
          </div>
        </dl>

        {slotLost && !panel && (
          <div className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
            {en
              ? 'That time was just taken — you were not charged. '
              : 'Ese horario se acaba de ocupar — no se te cobró. '}
            <Link href={`/${locale}/reservar`} className="font-semibold underline">
              {en ? 'Pick another time' : 'Elige otro horario'}
            </Link>
          </div>
        )}
        {/* An email's offer code (/reservar?oferta=), checked for this day before confirming; it rides only with a
            booking paid at the spa. Nothing shows without a stored code or a clear answer. */}
        {panel && session && !!clientId && choice === 'spa' && (
          <OfferCodeChip date={session.startDateTime.slice(0, 10)} clientId={clientId} locale={locale} className="mt-4" />
        )}
        {/* Offer emails, for the signed-in client: unticked; nothing shows if the route does not answer. */}
        {!!clientId && <MarketingOptIn source="signin" locale={locale} className="mt-4" />}
        {error && (
          <p id="checkout-error" role="alert" className="mt-4 text-xs text-red-600">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={pay}
          disabled={submitting || payAtSpa.reserving || staleSession || needsNewTime || (hasServices && !clientChecked)}
          aria-describedby={error ? 'checkout-error' : undefined}
          className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gold px-6 py-3 text-base font-semibold text-dark shadow-sm transition-colors hover:bg-gold-600 disabled:opacity-60"
        >
          {(submitting || payAtSpa.reserving) && <Loader2 className="h-4 w-4 animate-spin" />}
          {payButtonLabel({ dueCents: cardDueCents, choice, needsNewTime }, en)}
        </button>
        <p className="mt-3 text-center text-[11px] text-warm-gray">
          {cardDueCents > 0 && (
            <>
              {en ? 'Secure payment with Tilopay.' : 'Pago seguro con Tilopay.'}
              {hasServices &&
                (en
                  ? ' Your card is only charged once the booking is confirmed.'
                  : ' Tu tarjeta solo se cobra cuando la reserva queda confirmada.')}
            </>
          )}
        </p>
      </aside>
    </div>
  )
}

function EmptyState({
  icon,
  title,
  subtitle,
  cta,
}: {
  icon: React.ReactNode
  title: string
  subtitle?: string
  cta: React.ReactNode
}) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="mb-3 flex justify-center">{icon}</div>
      <h1 className="mb-2 text-xl font-display font-semibold text-dark">{title}</h1>
      {subtitle && <p className="mb-6 text-sm text-warm-gray">{subtitle}</p>}
      <div className="flex justify-center">{cta}</div>
    </div>
  )
}
