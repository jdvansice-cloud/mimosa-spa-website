/**
 * The site-wide online ("prepay") discount as a percent: a number from 0 to
 * 100, or null when the value is anything else.
 *
 * `site_settings.online_discount_percent` has no limit of its own in the
 * database, and POST /api/checkout takes it off every treatment paid online.
 * So each place that saves it, hands it out or charges with it reads it
 * through here: a value that is not a percent is never a discount.
 */
export function asDiscountPercent(value: unknown): number | null {
  const written = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof written !== 'number' || !Number.isFinite(written)) return null
  return written >= 0 && written <= 100 ? written : null
}
