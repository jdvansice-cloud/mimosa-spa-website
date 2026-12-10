'use client'

import { useEffect } from 'react'
import { track } from '@/lib/track'

/**
 * On the thank-you page of a paid order with an appointment: booking_completed
 * (paid online), once per order in this tab — the page refreshes itself while
 * cards are issued, and a reload must not count the booking again.
 */
export function BookingCompletedOnce({
  orderNumber,
  locale,
  locationId,
}: {
  orderNumber: string
  locale: string
  locationId?: number
}) {
  useEffect(() => {
    const key = `mimosa-booking-completed:${orderNumber}`
    try {
      if (window.sessionStorage.getItem(key)) return
      window.sessionStorage.setItem(key, '1')
    } catch {
      // storage unavailable: sent once for this mount
    }
    track('booking_completed', { locale, locationId, meta: { payment: 'online', orderNumber } })
  }, [orderNumber, locale, locationId])
  return null
}
