import { isFillerBirthDate } from '@/lib/mailer/placeholders'

/**
 * Picks which mb_clients rows deserve a birthday greeting today.
 *
 * Reception historically created Mindbody clients with the birth date set to
 * the day the record was created (often with year 2000 and the email
 * editar.correo@hotmail.com). Those are not birthdays. In 2026, 450 of the
 * 1,094 WhatsApp greetings went to such records. One real customer also has
 * several records sharing a phone, which would greet them more than once.
 * The filler test is the mailer's (isFillerBirthDate), so the greeting and
 * the birthday gift agree on who has a birthday.
 */

export interface BirthdayCandidate {
  id: string
  first_name: string | null
  email: string | null
  phone: string | null
  birth_date: string | null
  creation_date: string | null
}

// Mindbody stores phones loosely; WATI wants country code + number, no '+'.
export function normalizePhoneForWati(phone: string | null | undefined): string | null {
  const digits = (phone || '').replace(/\D/g, '')
  if (digits.length === 8) return `507${digits}`
  if (digits.length >= 10) return digits
  return null
}

/** True when the birth date is almost certainly a placeholder the desk typed, not the client's own. */
export function isPlaceholderBirthDate(c: Pick<BirthdayCandidate, 'birth_date' | 'creation_date'>): boolean {
  return isFillerBirthDate(c.birth_date, c.creation_date)
}

/** The rows to greet, in the order given: placeholder birth dates out, one record per phone. */
export function selectBirthdayClients<T extends BirthdayCandidate>(rows: T[]): T[] {
  const seenPhones = new Set<string>()
  const kept: T[] = []
  for (const c of rows) {
    if (isPlaceholderBirthDate(c)) continue
    const phone = normalizePhoneForWati(c.phone)
    if (phone) {
      if (seenPhones.has(phone)) continue
      seenPhones.add(phone)
    }
    kept.push(c)
  }
  return kept
}
