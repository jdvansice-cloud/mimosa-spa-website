import { Suspense } from 'react'
import { getTranslations } from 'next-intl/server'
import { BookingPageContent } from '@/components/booking/BookingPageContent'
import { GiftCodeChip } from '@/components/booking/GiftCodeChip'
import { ReservarParams } from '@/components/bookingPanel/ReservarParams'
import { MenuCategories } from '@/components/menu/MenuCategories'
import { RatingBadge } from '@/components/proof/RatingBadge'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import { Spinner } from '@/components/ui'
import { FEATURES } from '@/lib/nav'
import { buildPageMetadata } from '@/lib/seo'
import { getSiteImages } from '@/lib/site-images'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'booking' })
  return buildPageMetadata({
    locale,
    path: '/reservar',
    title: t('title'),
    description: t('subtitle'),
  })
}

export default async function BookingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params

  if (FEATURES.bookingPanel) return <PanelBookingPage locale={locale} />

  const t = await getTranslations('whatsapp')

  return (
    <>
      {/* Proof + WhatsApp strip: desktop only — on mobile the steps bar sits
          directly below the header so the widget gets the full viewport */}
      <div className="hidden sm:flex container-spa pt-6 flex-col items-center gap-3">
        <RatingBadge />
        <div className="flex items-center gap-3 text-sm text-warm-gray">
          <span>{t('bookPrompt')}</span>
          <WhatsAppBookingLink cta="booking_page_strip" variant="link" />
        </div>
      </div>
      <BookingPageContent />
    </>
  )
}

/**
 * With the booking panel, /reservar keeps its address (emails, WhatsApp,
 * Camila and campaigns link here) and shows the menu under a "Reservar"
 * header; every "Reservar" there opens the panel. ReservarParams opens it
 * straight away: on the treatment list, or for ?serviceId=, ?promotionId= and
 * ?replace=; it keeps ?promo= and ?gc= as today.
 */
async function PanelBookingPage({ locale }: { locale: string }) {
  const en = locale === 'en'
  const [t, categoryImages] = await Promise.all([
    getTranslations({ locale, namespace: 'whatsapp' }),
    getSiteImages([
      'category_body_treatments',
      'category_facial_treatments',
      'category_parejas',
      'category_packages',
      'category_giftcards',
      'category_membership',
      'category_promotions',
    ]),
  ])

  return (
    <div className="min-h-screen bg-cream">
      <section className="bg-beige py-12 text-center md:py-16">
        <div className="container-spa">
          <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.3em] text-gold-600">Mimosa Spa Retreat</p>
          <h1 className="text-balance font-display text-4xl font-semibold text-dark md:text-5xl">
            {en ? 'Book' : 'Reservar'}
          </h1>
          <span className="mx-auto mt-5 block h-[2px] w-12 bg-gold" aria-hidden />
          <p className="mt-5 text-sm text-warm-gray">
            {en
              ? 'Choose your treatment and we’ll show you the free times.'
              : 'Elige tu tratamiento y te mostramos los horarios libres.'}
          </p>
          <div className="mt-4 flex justify-center">
            <RatingBadge />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-warm-gray">
            <span>{t('bookPrompt')}</span>
            <WhatsAppBookingLink cta="booking_page_strip" variant="link" />
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container-spa">
          <Suspense fallback={null}>
            <GiftCodeChip />
          </Suspense>
          <Suspense fallback={<Spinner size="lg" className="py-12" />}>
            <MenuCategories locale={locale} categoryImages={categoryImages} />
          </Suspense>
        </div>
      </section>

      <Suspense fallback={null}>
        <ReservarParams locale={locale} />
      </Suspense>
    </div>
  )
}
