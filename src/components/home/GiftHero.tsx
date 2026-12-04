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

interface GiftHeroProps {
  season: GiftSeason
  /** Treatment gift cards are on sale: the wording may promise them. */
  treatments: boolean
  image?: string
  /** The Google rating line (a server component), shown under the buttons. */
  rating?: ReactNode
}

/**
 * The homepage hero during a gift season: it sells gift cards and keeps
 * booking as the second button. Shown instead of HeroSection, never with it.
 */
export function GiftHero({ season, treatments, image, rating }: GiftHeroProps) {
  const t = useTranslations('home.giftHero')
  const locale = useLocale()

  const seasonLine = { dic8: t('season.dic8'), navidad: t('season.navidad'), feb14: t('season.feb14') }[season]
  const cardName = { dic8: t('cardName.dic8'), navidad: t('cardName.navidad'), feb14: t('cardName.feb14') }[season]
  const steps = [treatments ? t('step1Treatments') : t('step1Amount'), t('step2'), t('step3')]
  const report = (button: 'gift' | 'book') => reportHeroClick(locale, { hero: 'gift', season, button })

  return (
    <>
      <section className="relative min-h-[90vh] flex items-center overflow-hidden bg-dark">
        {image && <Image src={image} alt="" fill priority className="object-cover" sizes="100vw" />}
        <div className="absolute inset-0 bg-gradient-to-b from-dark/70 via-dark/55 to-dark/75" />

        {/* The entrance is plain CSS: the words are in the page before any script
            runs, and a visitor who asks for reduced motion gets none. */}
        <div className="relative z-10 container-spa w-full py-12 md:py-20 grid items-center gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] text-white motion-safe:animate-slide-up">
          <div className="text-center lg:text-left">
            {/* Two columns only from 1024 px: narrower, the buttons' words broke onto two lines.
                Stacked, the season line stands alone and smaller so its date stays on one line. */}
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

          {/* What the recipient gets, in the look of the card's own page. Decoration only.
              It lists treatments only where treatment cards are on sale. */}
          <div aria-hidden className="mx-auto w-full max-w-[260px] lg:max-w-xs lg:rotate-2 rounded-2xl overflow-hidden bg-cream shadow-2xl">
            <div className="bg-dark text-cream text-center py-3">
              <p className="font-display text-xl leading-none">Mimosa</p>
              <p className="text-[10px] uppercase tracking-[0.3em] text-cream/70 mt-1.5">Spa Retreat</p>
            </div>
            <div className="px-5 py-4 text-center">
              <p className="text-xs text-dark/60">{t('cardFor')}</p>
              <p className="font-display text-2xl text-dark mb-3">{cardName}</p>
              <div className="border border-gold rounded-xl px-3 py-3 text-sm text-dark/80 leading-relaxed">
                <p>{treatments ? t('cardLine1') : t('cardNote1')}</p>
                <p>{treatments ? t('cardLine2') : t('cardNote2')}</p>
              </div>
              <p className="text-xs text-dark/60 mt-3">{t('cardFrom')}</p>
            </div>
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
