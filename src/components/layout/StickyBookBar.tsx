'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslations } from 'next-intl'
import { GIFT_SHOP_PATH } from '@/lib/nav'
import { stickyVisible } from '@/lib/home/stickyBar'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { useBagStore } from '@/lib/bag/store'
import { track } from '@/lib/track'
import { HomeBookingButton } from '@/components/shared/HomeBookingButton'

const BOOK_CLASS =
  'flex-1 rounded-full bg-gold px-6 py-3 text-center text-sm font-bold text-dark shadow-md transition-transform active:scale-95'

/**
 * One calm sticky button for phones, instead of the bottom menu. Hides while
 * the photo hero or the "Reserva directo" strip (data-sticky-hide) is on
 * screen, while the booking panel or the bag is open, and on booking, gift
 * shop and checkout pages.
 */
export function StickyBookBar({ locale, giftSeason }: { locale: string; giftSeason: boolean }) {
  const t = useTranslations('stickyBar')
  const pathname = usePathname()
  const panelOpen = useBookingPanel((s) => s.isOpen)
  const bagOpen = useBagStore((s) => s.isOpen)
  // false on the server and during hydration, true afterwards: the first paint never flashes the bar.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  )
  const [hideMarkerInView, setHideMarkerInView] = useState(false)

  useEffect(() => {
    const markers = Array.from(document.querySelectorAll('[data-sticky-hide]'))
    // No markers on the page counts as not in view (the cleanup below already reset it).
    if (markers.length === 0 || typeof IntersectionObserver === 'undefined') return
    const inView = new Set<Element>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inView.add(e.target)
          else inView.delete(e.target)
        }
        setHideMarkerInView(inView.size > 0)
      },
      { threshold: 0 }
    )
    markers.forEach((m) => observer.observe(m))
    return () => {
      observer.disconnect()
      setHideMarkerInView(false)
    }
  }, [pathname])

  if (!mounted || !stickyVisible({ pathname, panelOpen, bagOpen, hideMarkerInView })) return null

  const isHome = pathname === `/${locale}` || pathname === `/${locale}/`
  // Read after mount, on every render: the strip may be missing (no cards), then Reservar opens the booking flow.
  const stripPresent = isHome && !!document.getElementById('reserva-directo')

  const scrollToStrip = () => {
    const el = document.getElementById('reserva-directo')
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  const trackTap = (button: 'book' | 'gift') =>
    track('sticky_click', { locale, meta: { button, path: pathname } })

  return (
    <div
      className="lg:hidden fixed left-0 right-0 bottom-0 z-40 border-t border-beige-300 bg-cream/95 backdrop-blur-md"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="flex items-center gap-4 px-4 py-3">
        {stripPresent ? (
          <button
            type="button"
            className={BOOK_CLASS}
            onClick={() => {
              trackTap('book')
              scrollToStrip()
            }}
          >
            {t('book')}
          </button>
        ) : (
          <HomeBookingButton locale={locale} className={BOOK_CLASS} onClick={() => trackTap('book')}>
            {t('book')}
          </HomeBookingButton>
        )}
        {giftSeason && (
          <Link
            href={`/${locale}${GIFT_SHOP_PATH}`}
            onClick={() => trackTap('gift')}
            className="text-sm text-warm-gray underline underline-offset-4 hover:text-dark"
          >
            {t('gift')}
          </Link>
        )}
      </div>
    </div>
  )
}
