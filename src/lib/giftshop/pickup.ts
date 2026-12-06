/**
 * The state of a gift card to be picked up at a spa, and who may move it.
 * The state is not stored: it follows from two timestamps.
 */
export type PickupState = 'por_preparar' | 'lista' | 'entregada'

export interface PickupRow {
  pickup_config_id: string | null
  pickup_ready_at: string | null
  pickup_delivered_at: string | null
  order_status: string
  refunded: boolean
}

export function pickupState(r: PickupRow): PickupState {
  if (r.pickup_delivered_at) return 'entregada'
  if (r.pickup_ready_at) return 'lista'
  return 'por_preparar'
}

export type PickupAction = 'ready' | 'delivered' | 'undo' | 'resend_notice' | 'print_options'

// A card is listed only once its purchase is paid and the card issued: the
// gift shop's own orders say 'paid' / 'fulfilled'; the unified orders say
// 'captured' / 'posted' / 'invoiced' (paid) and 'fulfilled'. 'refunded' stays
// listed so a full admin can settle it (the desk is stopped below). Draft,
// authorized, booked, expired, cancelled and unpaid purchases never act.
const ACTIONABLE_STATUS: readonly string[] = ['paid', 'fulfilled', 'captured', 'posted', 'invoiced', 'refunded']

const STATES_FOR: Record<PickupAction, readonly PickupState[]> = {
  ready: ['por_preparar'],
  delivered: ['lista'],
  undo: ['lista', 'entregada'],
  resend_notice: ['lista'],
  print_options: ['por_preparar', 'lista'],
}

export function mayDoPickupAction(
  ctx: { locationConfigId: string | null },
  r: PickupRow,
  action: PickupAction
): boolean {
  if (!ACTIONABLE_STATUS.includes(r.order_status)) return false
  if (!STATES_FOR[action].includes(pickupState(r))) return false
  if (r.pickup_config_id == null) return false // not a pick-up card
  if (!ctx.locationConfigId) return true // full admin (null or empty)
  if (r.refunded || r.order_status === 'refunded') return false
  return r.pickup_config_id === ctx.locationConfigId
}

const STALE_MS = 3 * 24 * 60 * 60 * 1000

/** Waiting to be prepared for more than 3 days since the payment. */
export function isStale(r: PickupRow & { paid_at: string }, now: Date): boolean {
  if (pickupState(r) !== 'por_preparar') return false
  if (!ACTIONABLE_STATUS.includes(r.order_status) || r.refunded || r.order_status === 'refunded') return false
  const paid = Date.parse(r.paid_at)
  if (Number.isNaN(paid)) return false
  return now.getTime() - paid > STALE_MS
}
