// Addresses the desks type when a client has none ("editar.correo@hotmail.com"
// and the like): they reach nobody, so no offer email goes to them.

const PLACEHOLDER_LOCAL = /^(editar[._-]?correo|no[._-]?e?mail|sin[._-]?correo)\d*$/

export function isPlaceholderEmail(email: string): boolean {
  const local = email.trim().toLowerCase().split('@')[0] ?? ''
  return PLACEHOLDER_LOCAL.test(local)
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})/

/**
 * A birth date the desks typed to fill the field, not the client's own
 * (Mindbody, Dec 12 2026: of 1,626 birth dates, 741 share the record's
 * creation month and day, 609 of them in the year 2000; 143 fall within 3
 * years of the record's creation). A filler is (a) the record's creation
 * month and day, in any year (reception copied the day the record was made,
 * mostly with the year 2000), or (b) a birth year at or after the creation
 * year minus 3. One rule for the lifecycle greeting and the mailer's gift
 * (lib/booking/birthday-select). Unknown creation date, or a value that is
 * not a date: not a filler. Dates are read as text (`YYYY-MM-DD`, any time
 * after it ignored), never through a time zone.
 */
export function isFillerBirthDate(birthDate: string | null | undefined, creationDate: string | null | undefined): boolean {
  const birth = DATE.exec(birthDate ?? '')
  const created = DATE.exec(creationDate ?? '')
  if (!birth || !created) return false
  if (birth[2] === created[2] && birth[3] === created[3]) return true
  return Number(birth[1]) >= Number(created[1]) - 3
}
