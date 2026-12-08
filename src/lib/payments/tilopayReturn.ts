// A payment return that is signed for an email other than the order's.
//
// Tilopay signs the return with the buyer's email as IT holds it. Its payment
// page shows the email the site sent and lets the buyer change it (or the
// browser fill in another), and the signature then no longer validates with
// the email on the order. Seen on 6 and 7 Dec 2026: every approved return that
// failed the check had a different email at Tilopay than on the order (four
// orders, one of them only in its capitals), and every return that passed had
// the same one (fifteen). Each of the four buyers had paid, and landed on "we
// are verifying your payment" instead of the thank-you page.
//
// The signatures of those four returns were never seen (the log keeps no
// return address), so nothing here is taken on trust: the email Tilopay holds
// is only another value to check the signature with. A return is accepted when
// its signature validates, and for no other reason. The signature is keyed
// with the account's own secret, so the email it is checked with gives nobody
// a way to forge one.

import { verifyTilopayHash, type TilopayCallbackParams, type TilopayConsultResult } from './tilopay'

/** The return as it arrived, without the email it is to be checked with. */
export type TilopayReturn = Omit<TilopayCallbackParams, 'buyerEmail'>

/**
 * Whether the return's signature validates with an email Tilopay holds for
 * this order. False when Tilopay could not be asked or holds none: that is no
 * proof either way, and the caller goes on as for any return it cannot verify.
 */
export function signedForTilopayRecord(returned: TilopayReturn, record: TilopayConsultResult): boolean {
  if (!record.ok) return false
  const emails = new Set<string>()
  for (const t of record.transactions) {
    // Tilopay returns our number behind a merchant prefix ("XXXXXXXXX-MO-0003FD").
    const mine = t.orderNumber === returned.orderNumber || t.orderNumber.endsWith(`-${returned.orderNumber}`)
    if (mine && t.email) emails.add(t.email)
  }
  return [...emails].some((buyerEmail) => verifyTilopayHash({ ...returned, buyerEmail }))
}

/**
 * Whether a return names the very payment an order has on record: the same
 * Tilopay transaction and the same authorization, both present.
 *
 * This is not proof of anything (both travel in the return's address). It only
 * decides whether Tilopay is asked about an order that is already paid, so
 * that this public address cannot be used to make the site ask Tilopay at
 * will: someone who holds only an order number does not have them.
 */
export function namesTakenPayment(
  returned: { tpt?: string | null; auth?: string | null },
  taken: { tpt?: string | null; auth?: string | null }
): boolean {
  return !!taken.tpt && !!taken.auth && returned.tpt === taken.tpt && returned.auth === taken.auth
}
