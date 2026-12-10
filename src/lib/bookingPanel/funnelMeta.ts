import { sessionServices } from '@/lib/bag/appointmentPrice'
import type { BagSession } from '@/lib/bag/store'
import type { PaymentChoices } from './paymentChoices'
import type { PanelTreatment } from './types'

// The funnel events' meta that differs for a couples appointment (spec section 7):
// a single appointment's meta stays exactly what it was.

/** booking_step_confirm: what the payment choice offered; `mode: 'couples'` only for two. */
export function stepConfirmMeta(choices: PaymentChoices, couples: boolean) {
  return {
    online: choices.online,
    spa: choices.spa,
    reason: choices.reason,
    ...(couples ? { mode: 'couples' as const } : {}),
  }
}

/** bag_open: every treatment counts (a couple's two count as two); `mode: 'couples'` only for two. */
export function bagOpenMeta(session: BagSession | null, giftCards: number, valueCents: number) {
  return {
    services: session ? sessionServices(session).length : 0,
    giftCards,
    valueCents,
    ...(session?.couples ? { mode: 'couples' as const } : {}),
  }
}

/** booking_step_addons: how many add-ons were chosen (both people for two) and the minutes they add (once for two). */
export function addonsStepMeta(
  addons: readonly PanelTreatment[],
  couples: { companionAddon: PanelTreatment | null } | null,
): { count: number; minutes: number; mode?: 'couples' } {
  if (couples) {
    const booker = addons[0] ?? null
    const count = (booker ? 1 : 0) + (couples.companionAddon ? 1 : 0)
    const minutes = booker?.durationMinutes ?? couples.companionAddon?.durationMinutes ?? 0
    return { count, minutes, mode: 'couples' }
  }
  return { count: addons.length, minutes: addons.reduce((n, a) => n + a.durationMinutes, 0) }
}
