// Which payment choices checkout shows for an appointment. The rules are read
// top-down and the first that applies wins (spec, section 6).

export interface PaymentRulesInput {
  checkoutEnabled: boolean
  servicesEnabled: boolean
  allowPayAtSpa: boolean
  peakPrepayRequired: boolean
  peakDays: number[]
  /** YYYY-MM-DD, the appointment's day in Panama. */
  appointmentDate: string
  isPromotion: boolean
  /** Two people side by side (spec 2026-12-09 couples §8.3): always paid at the spa. Absent: a single appointment. */
  isCouples?: boolean
}

export type PaymentReason = 'online_off' | 'promotion' | 'couples' | 'peak' | 'spa_not_allowed' | null

export interface PaymentChoices {
  online: boolean
  spa: boolean
  preselected: 'online' | 'spa'
  reason: PaymentReason
}

const ONLY_SPA = (reason: PaymentReason): PaymentChoices => ({ online: false, spa: true, preselected: 'spa', reason })
const ONLY_ONLINE = (reason: PaymentReason): PaymentChoices => ({ online: true, spa: false, preselected: 'online', reason })

export function paymentChoices(i: PaymentRulesInput): PaymentChoices {
  if (!i.checkoutEnabled || !i.servicesEnabled) return ONLY_SPA('online_off')
  if (i.isPromotion) return ONLY_SPA('promotion')
  if (i.isCouples) return ONLY_SPA('couples')
  const weekday = new Date(`${i.appointmentDate}T12:00:00`).getDay()
  if (i.peakPrepayRequired && i.peakDays.includes(weekday)) return ONLY_ONLINE('peak')
  if (!i.allowPayAtSpa) return ONLY_ONLINE('spa_not_allowed')
  return { online: true, spa: true, preselected: 'online', reason: null }
}

// Plural day names, Monday first; index is Date.getDay() (0 = Sunday).
const DAYS_ES = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados']
const DAYS_EN = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]

/** "viernes, sábados y domingos": the peak days named in order, Monday to Sunday. */
export function peakDaysLabel(days: number[], en: boolean): string {
  const names = en ? DAYS_EN : DAYS_ES
  const list = MONDAY_FIRST.filter((d) => days.includes(d)).map((d) => names[d])
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} ${en ? 'and' : 'y'} ${list[list.length - 1]}`
}
