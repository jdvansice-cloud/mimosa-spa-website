/**
 * What an admin may do on one gift card.
 *
 *  - A full admin (no branch lock): everything.
 *  - A branch desk: everything on its own card (the card's series is the
 *    desk's own). On any other card, including one with no series, it may
 *    look, print, sync with Mindbody and send the emails again, and nothing
 *    that changes the card: edit, void, delete, mark as sold.
 *  - print_options (what a printed card shows) is also open to the spa a
 *    physical card is to be picked up at, until the card is delivered.
 */
export type CardAction =
  | 'view'
  | 'print'
  | 'sync'
  | 'resend'
  | 'edit'
  | 'void'
  | 'delete'
  | 'mark_sold'
  | 'print_options'

/**
 * The two pick-up fields are optional: their columns do not exist yet, and an
 * absent field means "not a pick-up card".
 */
export interface CardRef {
  gift_card_serial_config_id: string | null
  pickup_config_id?: string | null
  pickup_delivered_at?: string | null
}

// Open to a desk on every card, its own or not.
const ANY_CARD: readonly CardAction[] = ['view', 'print', 'sync', 'resend']

export function mayDoCardAction(
  ctx: { locationConfigId: string | null },
  card: CardRef,
  action: CardAction
): boolean {
  if (!ctx.locationConfigId) return true
  if (card.gift_card_serial_config_id === ctx.locationConfigId) return true
  if (ANY_CARD.includes(action)) return true
  return (
    action === 'print_options' &&
    card.pickup_config_id === ctx.locationConfigId &&
    card.pickup_delivered_at == null
  )
}
