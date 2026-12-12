// Dates for the day/time step, on Panama's clock (UTC-5 all year, no summer
// time). Dates are YYYY-MM-DD strings and times HH:MM, as availability sends
// them; the labels are written here rather than by Intl so they read the same
// in every browser ("3:00 pm", "JUE").

import { peakDaysLabel } from './paymentChoices'

/** How many seven-day pages "›" can reach (about two months ahead). */
export const MAX_WEEKS = 8

const PANAMA_OFFSET_MS = 5 * 3600 * 1000

/** Today's date in Panama. */
export function panamaToday(now: Date): string {
  return new Date(now.getTime() - PANAMA_OFFSET_MS).toISOString().slice(0, 10)
}

function utc(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function addDays(date: string, n: number): string {
  const t = utc(date)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

/** The seven dates of page `week`, counting from today. */
export function weekDates(today: string, week: number): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(today, week * 7 + i))
}

/** The page that shows `date`: the first one for no date or a past date, at most the last page. */
export function weekContaining(today: string, date: string | null): number {
  if (!date) return 0
  const days = Math.round((utc(date).getTime() - utc(today).getTime()) / 86_400_000)
  if (days < 0) return 0
  return Math.min(MAX_WEEKS - 1, Math.floor(days / 7))
}

/**
 * A promotion offered on some days only (`weekdays`, getDay() numbers, 0 =
 * Sunday) may be booked on `date`. No list, or an empty one, is any day.
 */
export function dayAllowed(date: string, weekdays: readonly number[] | null | undefined): boolean {
  if (!weekdays || weekdays.length === 0) return true
  return weekdays.includes(utc(date).getUTCDay())
}

/** Why a day is not offered: "Solo lunes, martes, miércoles y jueves" / "Only Mondays, … and Thursdays". */
export function onlyDaysLabel(weekdays: readonly number[], en: boolean): string {
  const days = peakDaysLabel([...weekdays], en)
  return en ? `Only ${days}` : `Solo ${days}`
}

const WEEKDAY_SHORT = {
  es: ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'],
  en: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
}
const WEEKDAY_LONG = {
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
}
const MONTH_SHORT = {
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
}
const MONTH_LONG = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
}

const lang = (locale: string) => (locale === 'en' ? 'en' : 'es')
const parts = (date: string) => {
  const t = utc(date)
  return { weekday: t.getUTCDay(), day: t.getUTCDate(), month: t.getUTCMonth() }
}

/** The day button's two lines: "JUE" over "10". */
export function dayChip(date: string, locale: string): { weekday: string; day: number } {
  const p = parts(date)
  return { weekday: WEEKDAY_SHORT[lang(locale)][p.weekday], day: p.day }
}

/** "jueves 10 de diciembre" / "Thursday, December 10". */
export function longDate(date: string, locale: string): string {
  const p = parts(date)
  return lang(locale) === 'en'
    ? `${WEEKDAY_LONG.en[p.weekday]}, ${MONTH_LONG.en[p.month]} ${p.day}`
    : `${WEEKDAY_LONG.es[p.weekday]} ${p.day} de ${MONTH_LONG.es[p.month]}`
}

/** "Jue 10 dic" / "Thu, Dec 10". */
export function shortDate(date: string, locale: string): string {
  const p = parts(date)
  if (lang(locale) === 'en') return `${WEEKDAY_LONG.en[p.weekday].slice(0, 3)}, ${MONTH_SHORT.en[p.month]} ${p.day}`
  const wd = WEEKDAY_LONG.es[p.weekday].slice(0, 3)
  return `${wd[0].toUpperCase()}${wd.slice(1)} ${p.day} ${MONTH_SHORT.es[p.month]}`
}

/** "15:00" → "3:00 pm" (en "3:00 PM"). */
export function timeLabel(time: string, locale: string): string {
  const [h, m] = time.split(':').map(Number)
  const h12 = h % 12 === 0 ? 12 : h % 12
  const suffix = h < 12 ? 'am' : 'pm'
  return `${h12}:${String(m).padStart(2, '0')} ${lang(locale) === 'en' ? suffix.toUpperCase() : suffix}`
}
