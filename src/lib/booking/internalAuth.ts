import { timingSafeEqual } from 'node:crypto'

// The site's own server calling its own booking route: the paid-order pipeline
// books for the order's client, whom /api/checkout took from the session. A
// browser call is booked for the signed-in client only; a call that carries
// this credential is booked for the client its body names. The credential is
// CRON_SECRET, which only the server holds (the crons use it the same way).

/** The headers that make a server-to-server call to /api/mindbody/book. Nothing when CRON_SECRET is not set. */
export function internalAuthHeaders(): Record<string, string> {
  const secret = process.env.CRON_SECRET
  return secret ? { Authorization: `Bearer ${secret}` } : {}
}

/** Whether a request carries the site's own credential. Never when CRON_SECRET is unset or empty. */
export function isInternalRequest(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const received = Buffer.from(req.headers.get('authorization') ?? '')
  // timingSafeEqual throws on a length mismatch: a header of another length is simply not the credential.
  return received.length === expected.length && timingSafeEqual(received, expected)
}
