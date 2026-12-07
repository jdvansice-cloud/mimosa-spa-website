// Phone numbers as the portal's sign-in compares them. No imports: usable from
// the server and from a page.

const digitsOf = (written: unknown): string =>
  typeof written === 'string' || typeof written === 'number' ? String(written).replace(/\D/g, '') : ''

/**
 * The number a WhatsApp message goes to, written one way only: digits, with
 * the country code in front. Eight digits are a Panamanian number, so they
 * get 507. The sender (lib/booking/wati.ts) writes numbers with this same
 * function, so what is stored, counted and compared for a sign-in code is the
 * number the code was really delivered to.
 */
export function whatsAppNumber(written: unknown): string {
  const digits = digitsOf(written)
  return digits.length === 8 && !digits.startsWith('507') ? `507${digits}` : digits
}

/**
 * Whether a WhatsApp message can be sent to this number at all. One rule for
 * the sender (lib/booking/wati.ts, which refuses the others) and for the gift
 * card checkout, so a number the sender would refuse is refused before the
 * buyer pays. Not sendable: no number; the 6000-0000 the desks type for a
 * client with no phone (a message to it would reach whoever owns that number);
 * a number of one repeated digit; and anything shorter than eleven digits with
 * its country code, which is not a complete mobile number of the countries the
 * spa serves (a Panamanian landline has ten).
 */
export function isSendableWhatsAppNumber(written: unknown): boolean {
  const number = whatsAppNumber(written)
  if (number === '50760000000' || number === '60000000') return false
  if (number.length < 11) return false
  return !/^(\d)\1{6}$/.test(number.slice(-7))
}

/**
 * The country codes the sign-in pages offer, each with how many digits a
 * number of that country has after the code.
 */
const NATIONAL_LENGTHS: Record<string, number[]> = {
  '507': [7, 8], // Panama: landlines have seven digits, mobiles eight
  '506': [8], // Costa Rica
  '1': [10], // USA and Canada
  '52': [10], // Mexico
  '57': [10], // Colombia
  '58': [10], // Venezuela
  '593': [9], // Ecuador
  '51': [9], // Peru
  '34': [9], // Spain
}

/** The country codes a number written WITHOUT one may belong to, going by its length. */
function codesFor(national: string): string[] {
  const fits = Object.keys(NATIONAL_LENGTHS).filter((code) => NATIONAL_LENGTHS[code].includes(national.length))
  // The spa is in Panama: a number of Panama's length with no country code is
  // Panamanian, not the same digits in Costa Rica.
  return fits.includes('507') ? ['507'] : fits
}

/**
 * Whether the number a code was delivered to (as `whatsAppNumber` writes it)
 * is the phone written on a client's record.
 *
 * A record that carries its country code must be that number exactly. A
 * record without one (the front desk often leaves it out) is that number
 * without its country code. Nothing looser: a number that only ends like the
 * record is another phone, and each number that passed for a record was one
 * more place to guess a code.
 */
export function samePhone(delivered: string, onRecord: unknown): boolean {
  const record = digitsOf(onRecord).replace(/^0+/, '')
  if (!delivered || record.length < 7) return false
  if (record === delivered) return true

  const carriesCode = Object.keys(NATIONAL_LENGTHS).some(
    (code) => record.startsWith(code) && NATIONAL_LENGTHS[code].includes(record.length - code.length)
  )
  if (carriesCode) return false

  return codesFor(record).some((code) => delivered === code + record)
}
