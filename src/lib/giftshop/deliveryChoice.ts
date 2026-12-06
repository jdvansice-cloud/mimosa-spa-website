// The delivery picker of the gift card shop, as pure rules the component
// follows (the project has no DOM tests): which choices are offered, what a
// choice clears, and what a pick-up card carries into the bag.

import type { DeliveryMethod } from './delivery'

/** In the order the shop shows them. */
export function deliveryOptions(o: {
  whatsappAvailable: boolean
  /** A treatment card is never sent by WhatsApp. */
  treatmentCard: boolean
  /** Some spa offers pick-up (the public settings' pickupBranches is not empty). */
  pickupOffered: boolean
}): DeliveryMethod[] {
  const out: DeliveryMethod[] = ['email']
  if (o.whatsappAvailable && !o.treatmentCard) out.push('whatsapp')
  out.push('self')
  if (o.pickupOffered) out.push('pickup')
  return out
}

interface ChoiceFields {
  deliveryMethod: DeliveryMethod
  recipientEmail: string
  recipientPhone: string
  scheduledDate: string
  pickupConfigId: string
}

/**
 * The form after the buyer picks a method. Pick-up clears the send day and
 * the recipient's contacts (a card collected at a spa has neither); any other
 * method clears the spa. Name and message stay.
 */
export function chooseDelivery<F extends ChoiceFields>(form: F, method: DeliveryMethod): F {
  if (method === 'pickup') {
    return { ...form, deliveryMethod: method, recipientEmail: '', recipientPhone: '', scheduledDate: '' }
  }
  return { ...form, deliveryMethod: method, pickupConfigId: '' }
}

/** A pick-up card needs a spa that is on today's list. */
export function pickupBranchError(
  form: Pick<ChoiceFields, 'deliveryMethod' | 'pickupConfigId'>,
  branches: ReadonlyArray<{ id: string }>,
): boolean {
  return form.deliveryMethod === 'pickup' && !branches.some((b) => b.id === form.pickupConfigId)
}

/** What a pick-up card adds to its bag line: the spa (checked again at checkout) and its name for the bag. */
export function pickupBagFields(
  form: Pick<ChoiceFields, 'deliveryMethod' | 'pickupConfigId'>,
  branches: ReadonlyArray<{ id: string; name: string }>,
): { gcPickupConfigId?: string; gcPickupName?: string } {
  if (form.deliveryMethod !== 'pickup') return {}
  const spa = branches.find((b) => b.id === form.pickupConfigId)
  return spa ? { gcPickupConfigId: spa.id, gcPickupName: spa.name } : {}
}
