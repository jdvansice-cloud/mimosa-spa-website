'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import { useParams } from 'next/navigation'
import { Menu, X, Calendar, User, MapPin } from 'lucide-react'
import { cn } from '@/lib/utils'
import { GIFT_CARDS_PATH, FEATURES } from '@/lib/nav'
import { LanguageSwitcher } from '@/components/ui'
import { HomeBookingButton } from '@/components/shared/HomeBookingButton'
import { BagIcon } from '@/components/bag/BagIcon'

// Button styles for sm and md sizes (matches Button component)
const smButtonStyles = "inline-flex items-center justify-center font-semibold rounded-lg transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 bg-gold text-dark hover:bg-gold-600 active:bg-gold-700 focus:ring-gold-500 shadow-sm hover:shadow-md px-4 py-2 text-sm gap-1.5"
const mdButtonStyles = "inline-flex items-center justify-center font-semibold rounded-lg transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 bg-gold text-dark hover:bg-gold-600 active:bg-gold-700 focus:ring-gold-500 shadow-sm hover:shadow-md px-6 py-3 text-base gap-2"

export function Header() {
  const t = useTranslations('navigation')
  const params = useParams()
  const locale = params.locale as string
  
  const [isScrolled, setIsScrolled] = useState(false)
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20)
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  // Close mobile menu on route change
  useEffect(() => {
    setIsMobileMenuOpen(false)
  }, [locale])

  const navItems = [
    { href: `/${locale}`, label: t('home') },
    { href: `/${locale}/menu`, label: t('menu') },
    // A seventh link does not fit the desktop row yet. Measured in Spanish with
    // the gift shop and the bag on: the row is too wide from 1024 to about
    // 1100 px, and again from 1280 px up (it needs about 1,226 px and the
    // container gives 1,216). Re-fit the row before turning this on.
    ...(FEATURES.parejas ? [{ href: `/${locale}/parejas`, label: t('couples') }] : []),
    ...(FEATURES.giftShop
      ? [{ href: `/${locale}${GIFT_CARDS_PATH}`, label: t('giftcards') }]
      : []),
    { href: `/${locale}/promociones`, label: t('promotions') },
    { href: `/${locale}/nosotros`, label: t('about') },
    { href: `/${locale}/galeria`, label: t('gallery') },
  ]

  return (
    <header
      className={cn(
        'fixed top-0 left-0 right-0 z-40 transition-all duration-300',
        isScrolled
          ? 'bg-dark/95 backdrop-blur-md shadow-lg'
          : 'bg-dark'
      )}
    >
      <div className="container-spa">
        {/* Desktop row from 1024 to 1279 px: at full size the logo, the links
            and the actions need about 1,140 px once the gift shop and the bag
            are on, and the row is about 950 px wide. In that range the links
            are smaller, the gaps grow with the window, and the buttons lose
            their icons, so every label stays on one line. The `max-xl:`
            classes stop at 1280 px and the `xl:` gaps take over there, so
            from 1280 px up nothing changes. */}
        <nav className="flex items-center justify-between h-20 lg:max-xl:gap-4">
          {/* Logo - Full logo image */}
          <Link href={`/${locale}`} className="flex-shrink-0">
            <div className="relative h-12 w-40">
              <Image
                src="/Logo_mimosa.png"
                alt="Mimosa Spa Retreat"
                fill
                className="object-contain object-left"
                priority
              />
            </div>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center gap-[clamp(16px,6.25vw_-_48px,32px)] xl:gap-8">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-cream/90 hover:text-gold font-medium transition-colors whitespace-nowrap max-xl:text-sm"
              >
                {item.label}
              </Link>
            ))}
          </div>

          {/* Desktop Actions */}
          <div className="hidden lg:flex items-center whitespace-nowrap gap-[clamp(8px,3.125vw_-_24px,16px)] xl:gap-4">
            {/* Below 1280 px the switcher shows the flag and the code without its globe icon */}
            <LanguageSwitcher variant="dark" className="max-xl:[&_svg]:hidden" />
            {FEATURES.bag && <BagIcon locale={locale} />}
            <Link
              href={`/${locale}/portal`}
              className="p-2 rounded-lg text-cream/80 hover:text-gold hover:bg-cream/10 transition-colors"
              title={t('portal')}
            >
              <User className="h-5 w-5" />
            </Link>
            <Link
              href={`/${locale}/ubicaciones`}
              className="inline-flex items-center gap-2 px-4 max-xl:px-3 py-2 rounded-lg border-2 border-cream/60
                       text-cream text-sm font-semibold hover:bg-cream hover:text-dark transition-colors"
            >
              <MapPin className="h-4 w-4 flex-shrink-0 max-xl:hidden" />
              {locale === 'en' ? 'Locations' : 'Ubicaciones'}
            </Link>
            <HomeBookingButton locale={locale} className={cn(smButtonStyles, 'max-xl:px-3')}>
              <Calendar className="h-4 w-4 flex-shrink-0 max-xl:hidden" />
              {t('book')}
            </HomeBookingButton>
          </div>

          {/* Mobile: bag + menu button */}
          {FEATURES.bag && (
            <div className="lg:hidden ml-auto mr-1">
              <BagIcon locale={locale} />
            </div>
          )}
          <button
            className="lg:hidden p-2 rounded-lg hover:bg-cream/10 transition-colors"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? (
              <X className="h-6 w-6 text-cream" />
            ) : (
              <Menu className="h-6 w-6 text-cream" />
            )}
          </button>
        </nav>
      </div>

      {/* Mobile Menu - z-[60] to appear above BookingNav which has z-50 */}
      <div
        className={cn(
          'lg:hidden fixed inset-x-0 top-20 z-[60] bg-dark backdrop-blur-md',
          'border-b border-cream/10 shadow-lg',
          'transition-all duration-300 ease-in-out',
          isMobileMenuOpen
            ? 'opacity-100 visible translate-y-0'
            : 'opacity-0 invisible -translate-y-4'
        )}
      >
        <div className="container-spa py-6 space-y-4">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="block py-3 text-lg font-medium text-cream/90 hover:text-gold transition-colors border-b border-cream/10"
              onClick={() => setIsMobileMenuOpen(false)}
            >
              {item.label}
            </Link>
          ))}

          <Link
            href={`/${locale}/ubicaciones`}
            className="block py-3 text-lg font-medium text-cream/90 hover:text-gold transition-colors border-b border-cream/10"
            onClick={() => setIsMobileMenuOpen(false)}
          >
            {locale === 'en' ? 'Locations' : 'Ubicaciones'}
          </Link>

          <Link
            href={`/${locale}/portal`}
            className="block py-3 text-lg font-medium text-cream/90 hover:text-gold transition-colors border-b border-cream/10"
            onClick={() => setIsMobileMenuOpen(false)}
          >
            {t('portal')}
          </Link>

          <div className="pt-4 flex items-center justify-between">
            <LanguageSwitcher variant="dark" />
            <HomeBookingButton
              locale={locale}
              className={mdButtonStyles}
              onClick={() => setIsMobileMenuOpen(false)}
            >
              <Calendar className="h-4 w-4 flex-shrink-0" />
              {t('book')}
            </HomeBookingButton>
          </div>
        </div>
      </div>
    </header>
  )
}
