import { getClientVisits } from '@/lib/booking/mindbody'
import { addDays } from '@/lib/bookingPanel/dates'

// "Has this client been to Mimosa before this appointment?", for offers kept
// for a first visit. One place, asked by GET /api/offers/check (checkout's
// line) and by POST /api/checkout/reserve (the booking itself).

/** Mindbody's visits start long before the site: from here on is all of them. */
const FROM = '2010-01-01'
/** Mindbody's largest page. */
const PAGE = 200
/** 4,000 visits with none that counts is not a real client: throw rather than guess. */
const MAX_PAGES = 20

const COUNTED = new Set(['completed', 'arrived'])

/**
 * A visit that happened: an appointment Completed or Arrived. A visit with no
 * appointment status (none, empty or "None", as Mindbody writes it for a
 * visit that is not an appointment) counts when the client was signed in.
 * Booked, cancelled, late-cancelled and no-show ones never count.
 */
export function visitCounts(v: { AppointmentStatus?: string | null; SignedIn?: boolean | null }): boolean {
  const status = (v.AppointmentStatus ?? '').trim().toLowerCase()
  if (!status || status === 'none') return v.SignedIn === true
  return COUNTED.has(status)
}

/**
 * True when the client has a visit that counts (visitCounts) on a day before
 * `appointmentDate` (YYYY-MM-DD, Panama), paging on while a page has none and
 * more exist. A Mindbody failure is thrown, never read as "no visit".
 */
export async function hasEarlierVisit(clientId: number | string, appointmentDate: string): Promise<boolean> {
  const endDate = addDays(appointmentDate, -1)
  let offset = 0
  for (let page = 0; page < MAX_PAGES; page++) {
    const { visits, pagination } = await getClientVisits({
      clientId: String(clientId),
      startDate: FROM,
      endDate,
      limit: PAGE,
      offset,
    })
    if (visits.some(visitCounts)) return true
    offset += visits.length
    if (visits.length === 0 || offset >= (pagination?.TotalResults ?? 0)) return false
  }
  throw new Error(`hasEarlierVisit: more than ${MAX_PAGES * PAGE} visits read for client ${clientId} without an answer`)
}
