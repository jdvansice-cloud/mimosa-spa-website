// The time on the spa's clock of a sale kept in mb_sales.
//
// Mindbody's /sale/sales gives a sale four time fields. Read from its answers
// on 7 Dec 2026, for sales of Dec 2025 and of Nov and Dec 2026 (about 2,100
// sales, no exception), and checked against the clock with a sale just made:
//
//   SaleDate              the spa's date
//   SaleTime              the UTC time of day
//   SaleDateTime          those two together: the spa's date + the UTC time of day
//   OriginalSaleDateTime  the true UTC moment (so the NEXT date for a sale
//                         made after 19:00 in Panama)
//
// The sync stores SaleDateTime as it comes. So `sale_date` is right, and every
// figure grouped by it, while the time part of `sale_datetime` is 5 hours ahead
// of the spa's clock: a sale made between 19:00 and 23:59 is stored as 00:00 to
// 04:59 of the SAME date. Nothing is lost, so the time is turned back here when
// it is read. Never read the hour straight from the column.
//
// Appointment times (mb_appointments) are the spa's clock already.

/** Panama is 5 hours behind UTC all year: it has no daylight saving. */
const HOURS_BEHIND_UTC = 5

/**
 * "HH:MM:SS" on the spa's clock for a stored `sale_datetime`
 * ("YYYY-MM-DDTHH:MM:SS"). The date part needs no change: it is the spa's.
 */
export function saleSpaClock(saleDatetime: string): string {
  const hour = (Number(saleDatetime.slice(11, 13)) + 24 - HOURS_BEHIND_UTC) % 24
  return `${String(hour).padStart(2, '0')}${saleDatetime.slice(13, 19)}`
}

/** The hour (0 to 23) on the spa's clock for a stored `sale_datetime`. */
export function saleSpaHour(saleDatetime: string): number {
  return Number(saleSpaClock(saleDatetime).slice(0, 2))
}
