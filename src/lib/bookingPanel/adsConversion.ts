import type { BookedRecord } from '@/lib/bookingPanel/afterReserve'

/** The Google Ads booking conversion, the same one today's booking widget sends (SuccessStep). */
export const BOOKING_CONVERSION_SEND_TO = 'AW-965602203/sZRACL3F-IccEJvXt8wD'

type Gtag = (...args: unknown[]) => void

/** sessionStorage key that marks this booking's conversion as sent. */
export function conversionSentKey(record: BookedRecord): string {
  return `mimosa-ads-booked:${record.confirmationNumber || record.at}`
}

/** The same mark for a booking paid online, by its order number. */
export function paidConversionKey(orderNumber: string): string {
  return `mimosa-ads-booked:order:${orderNumber}`
}

export interface ConversionDeps {
  gtag?: Gtag
  storage?: Pick<Storage, 'getItem' | 'setItem'>
}

/**
 * Sends the booking conversion once per key: a reload of the confirmation, or
 * the summary shown twice on one page, sends nothing more. Without gtag
 * (blocked or not loaded) nothing is sent or marked. Returns whether it sent.
 */
function sendOnce(key: string, extra: Record<string, string>, deps: ConversionDeps): boolean {
  if (!deps.gtag) return false
  try {
    if (deps.storage?.getItem(key)) return false
  } catch {
    // Storage unreadable: send anyway, a duplicate is better than a lost booking.
  }
  deps.gtag('event', 'conversion', { send_to: BOOKING_CONVERSION_SEND_TO, ...extra })
  try {
    deps.storage?.setItem(key, '1')
  } catch {
    // Storage full or blocked: nothing to mark.
  }
  return true
}

/** A booking from the panel, paid at the spa: once per booking. */
export function sendBookingConversion(record: BookedRecord, deps: ConversionDeps): boolean {
  return sendOnce(conversionSentKey(record), {}, deps)
}

/**
 * A booking paid online, from checkout's thank-you page: once per order in
 * this tab. The order number goes as the transaction id, so Google counts it
 * once even when the page is opened again in another tab.
 */
export function sendPaidBookingConversion(orderNumber: string, deps: ConversionDeps): boolean {
  return sendOnce(paidConversionKey(orderNumber), { transaction_id: orderNumber }, deps)
}

/**
 * Runs `run` once the Google tag has set gtag up. The tag loads after the page,
 * so a confirmation shown as the page loads (checkout's thank-you page) may come
 * first: it looks every 250 ms and gives up after 10 s (a blocked tag).
 * Returns a function that stops the wait.
 */
export function whenGtag(run: (gtag: Gtag) => void, getGtag: () => Gtag | undefined): () => void {
  let tries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const attempt = () => {
    const gtag = getGtag()
    if (gtag) {
      run(gtag)
      return
    }
    tries += 1
    if (tries < 40) timer = setTimeout(attempt, 250)
  }
  attempt()
  return () => clearTimeout(timer)
}
