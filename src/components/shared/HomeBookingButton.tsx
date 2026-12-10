'use client'

import { useCallback, ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { usePortalStore, selectIsAuthenticated } from '@/lib/portal/store'
import { useBookingStore } from '@/lib/booking/store'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { FEATURES } from '@/lib/nav'

interface HomeBookingButtonProps {
  locale: string
  children: ReactNode
  className?: string
  onClick?: () => void
  /** Return true when the tap was handled (e.g. scrolled to a strip): no navigation then. */
  intercept?: () => boolean
}

/**
 * The site's Reservar button (header, hero, sticky bar, homepage section).
 * Unlike BookingButton (for menu), this does NOT pre-select any service: with
 * the booking panel it opens the panel on the treatment list; without it, it
 * goes to /reservar.
 */
export function HomeBookingButton({ locale, children, className, onClick, intercept }: HomeBookingButtonProps) {
  const router = useRouter()
  const isAuthenticated = usePortalStore(selectIsAuthenticated)
  const mindbodyClientId = usePortalStore(state => state.mindbodyClientId)

  const handleClick = useCallback(() => {
    // Call optional onClick handler (e.g., close mobile menu)
    onClick?.()
    if (intercept?.()) return

    // With the booking panel, Reservar opens it over this page on the list of
    // treatments by category (owner, Dec 9 2026).
    if (FEATURES.bookingPanel) {
      useBookingPanel.getState().open({ entry: 'button' })
      return
    }

    // If a finished booking is still on screen, start a fresh one — otherwise
    // clicking Reservar while on /reservar would just stay on the success page.
    const { currentStep, resetForNewBooking } = useBookingStore.getState()
    if (currentStep === 'success' || currentStep === 'confirm') {
      resetForNewBooking()
    }

    // Auth happens at the end of the flow now — everyone goes straight to
    // the widget and browses availability first.
    router.push(`/${locale}/reservar`)
  }, [isAuthenticated, mindbodyClientId, locale, router, onClick, intercept])

  return (
    <button
      onClick={handleClick}
      className={className}
    >
      {children}
    </button>
  )
}
