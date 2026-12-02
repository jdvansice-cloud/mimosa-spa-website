// How long an online-issued card is valid. A catalogue item may set its own
// validity in months (Privilege cards differ by tier: 12 and 18 months);
// without one, a card is valid for a year, as before.

export const MAX_VALIDITY_MONTHS = 60

/** A usable validity in months, or null when the item does not set one. */
export function validityMonthsOf(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isInteger(n) && n >= 1 && n <= MAX_VALIDITY_MONTHS ? n : null
}

/** The expiry date of a card issued at `now`. */
export function expiryDate(now: Date, validityMonths: unknown): Date {
  const months = validityMonthsOf(validityMonths)
  if (months == null) return new Date(now.getTime() + 365 * 24 * 3600 * 1000)
  // Calendar months, clamped to the end of the month (Aug 31 + 6 months = Feb 28/29).
  const d = new Date(now.getTime())
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, lastDay))
  return d
}

// The conditions under a card are the spa's general ones, written once in the
// admin ("Validez de 12 meses a partir de la fecha de compra"). A card that
// prints its own date ("Válida hasta 2 de junio de 2028") may last longer or
// shorter than that, and the two lines would then contradict each other.
const VALIDITY_WORD = /valide[zs]|vigencia|vigente|v[aá]lid[ao]s?|valid(ity)?/i
const PERIOD = /(?:\d+|\bun|\buna|\bone)\s+(?:mes(?:es)?|months?|a[nñ]os?|years?|semanas?|weeks?|d[ií]as?|days?)\b/i

/**
 * The conditions to print under a card. On a card that shows its own expiry
 * date, a line stating a general validity period is left out; the date on the
 * card is the one that counts.
 */
export function conditionsForDatedCard(conditions: string[], hasOwnDate: boolean): string[] {
  if (!hasOwnDate) return conditions
  return conditions.filter((line) => !(VALIDITY_WORD.test(line) && PERIOD.test(line)))
}
