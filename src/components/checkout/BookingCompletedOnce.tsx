'use client'

import { useEffect } from 'react'
import { track } from '@/lib/track'
import { sendPaidBookingConversion, whenGtag } from '@/lib/bookingPanel/adsConversion'

/**
 * On the thank-you page of a paid order with an appointment: booking_completed
 * (paid online), once per order in this tab — the page refreshes itself while
 * cards are issued, and a reload must not count the booking again. Google Ads
 * hears of it too, as of a booking paid at the spa (its own once-per-order mark).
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

  useEffect(() => {
    let storage: Storage | undefined
    try {
      storage = window.sessionStorage
    } catch {
      storage = undefined
    }
    return whenGtag(
      (gtag) => sendPaidBookingConversion(orderNumber, { gtag, storage }),
      () => window.gtag,
    )
  }, [orderNumber])
  return null
}
