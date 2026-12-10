import type { BookedRecord } from '@/lib/bookingPanel/afterReserve'

/** The Google Ads booking conversion, the same one today's booking widget sends (SuccessStep). */
export const BOOKING_CONVERSION_SEND_TO = 'AW-965602203/sZRACL3F-IccEJvXt8wD'

/** sessionStorage key that marks this booking's conversion as sent. */
export function conversionSentKey(record: BookedRecord): string {
  return `mimosa-ads-booked:${record.confirmationNumber || record.at}`
}

export interface ConversionDeps {
  gtag?: (...args: unknown[]) => void
  storage?: Pick<Storage, 'getItem' | 'setItem'>
}

/**
 * Sends the booking conversion once per booking: a reload of the confirmation,
 * or the summary shown twice on one page, sends nothing more. Without gtag
 * (blocked or not loaded) nothing is sent or marked. Returns whether it sent.
 */
export function sendBookingConversion(record: BookedRecord, deps: ConversionDeps): boolean {
  if (!deps.gtag) return false
  const key = conversionSentKey(record)
  try {
    if (deps.storage?.getItem(key)) return false
  } catch {
    // Storage unreadable: send anyway, a duplicate is better than a lost booking.
  }
  deps.gtag('event', 'conversion', { send_to: BOOKING_CONVERSION_SEND_TO })
  try {
    deps.storage?.setItem(key, '1')
  } catch {
    // Storage full or blocked: nothing to mark.
  }
  return true
}
