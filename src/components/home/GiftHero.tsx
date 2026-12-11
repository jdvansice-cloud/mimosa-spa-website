'use client'

import Image from 'next/image'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { Calendar, Gift } from 'lucide-react'
import { HomeBookingButton } from '@/components/shared/HomeBookingButton'
import { reportHeroClick } from '@/lib/home/heroClick'
import { GIFT_SHOP_PATH } from '@/lib/nav'
import type { GiftSeason } from '@/lib/home/giftHero'

// The two hero buttons, sized like the booking hero's (Button's lg size).
const buttonBase =
  'inline-flex items-center justify-center font-semibold rounded-lg transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 px-8 py-4 text-lg gap-2.5 w-full sm:w-auto'
const giftButton = `${buttonBase} bg-gold text-dark hover:bg-gold-600 active:bg-gold-700 focus:ring-gold-500 shadow-sm hover:shadow-md`
const bookButton = `${buttonBase} border-2 border-white text-white hover:bg-white hover:text-dark focus:ring-white shadow-lg`
// The compact hero's pair: smaller on a phone, where the two share one line.
const compactBase =
  'inline-flex items-center justify-center font-semibold rounded-lg transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 px-3 py-3 text-base gap-2 whitespace-nowrap sm:px-8 sm:py-4 sm:text-lg sm:gap-2.5'
const giftButtonCompact = `${compactBase} bg-gold text-dark hover:bg-gold-600 active:bg-gold-700 focus:ring-gold-500 shadow-sm hover:shadow-md`
const bookButtonCompact = `${compactBase} border-2 border-white text-white hover:bg-white hover:text-dark focus:ring-white shadow-lg`

interface GiftHeroProps {
  season: GiftSeason
  /** Treatment gift cards are on sale: the wording may promise them. */
  treatments: boolean
  image?: string
  /** The Google rating line (a server component), shown under the buttons. */
  rating?: ReactNode
  /** The redesigned homepage: a short photo with Regalar and Reservar, the booking strip right below it. */
  compact?: boolean
}

/**
 * The homepage hero during a gift season: it sells gift cards and keeps
 * booking as the second button. Shown instead of HeroSection, never with it.
 */
export function GiftHero({ season, treatments, image, rating, compact }: GiftHeroProps) {
  const t = useTranslations('home.giftHero')
  // The compact pair's "Reservar" is the sticky bar's word, so the gift wording stays as approved.
  const tBar = useTranslations('stickyBar')
  const locale = useLocale()

  const seasonLine = { dic8: t('season.dic8'), navidad: t('season.navidad'), feb14: t('season.feb14') }[season]
  const steps = [treatments ? t('step1Treatments') : t('step1Amount'), t('step2'), t('step3')]
  const report = (button: 'gift' | 'book') => reportHeroClick(locale, { hero: 'gift', season, button })

  if (compact) {
    return (
      <section data-sticky-hide className="relative h-[300px] md:h-[55vh] flex items-center overflow-hidden bg-dark">
        {image && <Image src={image} alt="" fill priority className="object-cover object-[70%_center] lg:object-center" sizes="100vw" />}
        <div className="absolute inset-0 bg-gradient-to-b from-dark/70 via-dark/55 to-dark/75 lg:bg-gradient-to-r lg:from-dark/80 lg:via-dark/45 lg:to-dark/10" />
        <div className="relative z-10 container-spa w-full text-white text-center lg:text-left motion-safe:animate-slide-up">
          <div className="lg:max-w-[56%]">
            <span className="text-gold text-xs sm:text-sm tracking-[0.12em] sm:tracking-[0.2em] uppercase font-medium drop-shadow-lg text-balance">
              {seasonLine}
            </span>
            <h1
              className="mt-3 mb-4 text-3xl md:text-5xl font-display font-semibold leading-tight text-balance"
              style={{ textShadow: '2px 2px 8px rgba(0,0,0,0.5)' }}
            >
              {t('title')}
            </h1>
            {/* Regalar and Reservar side by side, also on a phone: until the visitor scrolls
                past this photo and the booking strip, no other Reservar is on screen. */}
            <div className="flex justify-center gap-2 sm:gap-4 lg:justify-start">
              <Link href={`/${locale}${GIFT_SHOP_PATH}`} className={`${giftButtonCompact} flex-1 sm:flex-none`} onClick={() => report('gift')}>
                <Gift className="h-5 w-5 flex-shrink-0" />
                {t('cta')}
              </Link>
              <HomeBookingButton locale={locale} className={`${bookButtonCompact} flex-1 sm:flex-none`} onClick={() => report('book')}>
                <Calendar className="h-5 w-5 flex-shrink-0" />
                {tBar('book')}
              </HomeBookingButton>
            </div>
            {rating && <div className="mt-4 flex justify-center lg:justify-start">{rating}</div>}
          </div>
        </div>
      </section>
    )
  }

  return (
    <>
      <section className="relative min-h-[90vh] flex items-center overflow-hidden bg-dark">
        {/* The photo's subject is expected right of centre (the words keep to the left
            on a wide screen). A narrow screen shows only a slice of it, so the slice
            is taken from that side instead of the middle. */}
        {image && <Image src={image} alt="" fill priority className="object-cover object-[70%_center] lg:object-center" sizes="100vw" />}
        {/* Stacked, the words sit over the whole photo, so it is dimmed evenly. From
            1024 px the words keep to the left and the right is left clear for what
            the photo shows (the owner's banner: the gift bag and card). */}
        <div className="absolute inset-0 bg-gradient-to-b from-dark/70 via-dark/55 to-dark/75 lg:bg-gradient-to-r lg:from-dark/80 lg:via-dark/45 lg:to-dark/10" />

        {/* The entrance is plain CSS: the words are in the page before any script
            runs, and a visitor who asks for reduced motion gets none. */}
        <div className="relative z-10 container-spa w-full py-12 md:py-20 text-white motion-safe:animate-slide-up">
          <div className="text-center lg:text-left lg:max-w-[56%]">
            {/* To the left only from 1024 px: narrower, the buttons' words broke onto two lines.
                Centred, the season line stands alone and smaller so its date stays on one line. */}
            <div className="flex items-center justify-center lg:justify-start gap-4 mb-6">
              <span className="hidden lg:block w-10 h-px bg-gold" />
              <span className="text-gold text-xs sm:text-sm tracking-[0.12em] sm:tracking-[0.2em] uppercase font-medium drop-shadow-lg text-balance">
                {seasonLine}
              </span>
            </div>

            <h1
              className="text-4xl md:text-5xl lg:text-6xl font-display font-semibold leading-tight mb-5 text-balance"
              style={{ textShadow: '2px 2px 8px rgba(0,0,0,0.5)' }}
            >
              {t('title')}
            </h1>

            <p
              className="text-base md:text-xl text-white/90 mb-8 font-light max-w-xl mx-auto lg:mx-0"
              style={{ textShadow: '1px 1px 4px rgba(0,0,0,0.5)' }}
            >
              {treatments ? t('subtitleTreatments') : t('subtitleAmount')}
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4">
              <Link href={`/${locale}${GIFT_SHOP_PATH}`} className={giftButton} onClick={() => report('gift')}>
                <Gift className="h-5 w-5 flex-shrink-0" />
                {t('cta')}
              </Link>
              <HomeBookingButton locale={locale} className={bookButton} onClick={() => report('book')}>
                <Calendar className="h-5 w-5 flex-shrink-0" />
                {t('bookCta')}
              </HomeBookingButton>
            </div>

            {rating && <div className="mt-6 flex justify-center lg:justify-start">{rating}</div>}
          </div>
        </div>
      </section>

      <div className="bg-cream border-b border-beige-300">
        <ol className="container-spa grid grid-cols-1 sm:grid-cols-3 gap-3 py-5 text-sm text-dark">
          {steps.map((step, i) => (
            <li key={step} className="flex items-center sm:justify-center gap-3">
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-gold text-dark font-semibold">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </div>
    </>
  )
}
