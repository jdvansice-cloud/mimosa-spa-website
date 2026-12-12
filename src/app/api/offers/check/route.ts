import { NextRequest, NextResponse } from 'next/server'
import { sessionClientId } from '@/lib/portal/ownClient'
import { ordersAdminClient } from '@/lib/orders/pipeline'
import { checkOffer } from '@/lib/mailer/offers'
import { hasEarlierVisit } from '@/lib/mailer/earlierVisit'
import { sanitizeOfferCode } from '@/lib/bookingPanel/reservarParams'
import { checkRateLimit, createRateLimitHeaders, getClientIdentifier, RATE_LIMIT_STANDARD } from '@/lib/booking/rate-limit'

export const dynamic = 'force-dynamic'

// GET /api/offers/check?code=&date= — checkout's offer line (OfferCodeChip):
// does an email's offer code hold for the signed-in client on this day
// (YYYY-MM-DD, Panama)? Answers checkOffer's result as it is. Only a line on
// the page: the reserve route checks the code again when it books, and
// nothing here ever stops a booking. Logs name the client by id only.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar day written YYYY-MM-DD (never 2026-02-30). */
function isDay(date: string | null): date is string {
  if (!date || !DATE_RE.test(date)) return false
  const at = new Date(`${date}T12:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === date
}

export async function GET(request: NextRequest) {
  // A first-visit offer asks Mindbody, whose calls are metered.
  const rateLimit = checkRateLimit(`offer-check:${getClientIdentifier(request)}`, RATE_LIMIT_STANDARD)
  if (!rateLimit.success) {
    return NextResponse.json({ error: 'too_many' }, { status: 429, headers: createRateLimitHeaders(rateLimit) })
  }

  let clientId: number | null
  try {
    clientId = await sessionClientId()
  } catch (err) {
    console.error('[mailer] offer check: could not read the linked client:', err instanceof Error ? err.message : 'unknown')
    return NextResponse.json({ error: 'unavailable' }, { status: 500 })
  }
  if (clientId === null) return NextResponse.json({ error: 'not_signed_in' }, { status: 401 })
  const client = clientId

  const code = sanitizeOfferCode(request.nextUrl.searchParams.get('code'))
  const date = request.nextUrl.searchParams.get('date')
  if (!code || !isDay(date)) return NextResponse.json({ error: 'bad_request' }, { status: 400 })

  try {
    const check = await checkOffer(ordersAdminClient(), {
      code,
      clientId: String(client),
      appointmentDate: date,
      hasEarlierVisit: () => hasEarlierVisit(client, date),
    })
    return NextResponse.json(check)
  } catch {
    console.error('[mailer] offer check: the offer could not be checked', { clientId: client, code })
    return NextResponse.json({ error: 'unavailable' }, { status: 500 })
  }
}
