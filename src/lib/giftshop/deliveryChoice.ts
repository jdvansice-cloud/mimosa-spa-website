// The delivery picker of the gift card shop, as pure rules the component
// follows (the project has no DOM tests): which choices are offered, what a
// choice clears, and what a pick-up card carries into the bag.

import type { DeliveryMethod } from './delivery'

/** In the order the shop shows them. */
export function deliveryOptions(o: {
  /** WhatsApp delivery is on in the shop's settings; every kind of card may use it. */
  whatsappAvailable: boolean
  /** Some spa offers pick-up (the public settings' pickupBranches is not empty). */
  pickupOffered: boolean
}): DeliveryMethod[] {
  const out: DeliveryMethod[] = ['email']
  if (o.whatsappAvailable) out.push('whatsapp')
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

/**
 * What a card's delivery adds to its bag line, whatever the kind of card: each
 * contact only for the method that uses it (the form keeps what was typed in
 * the other fields), and the send day only for a card that is sent.
 */
export function contactBagFields(
  form: Pick<ChoiceFields, 'deliveryMethod' | 'recipientEmail' | 'recipientPhone' | 'scheduledDate'>,
): { recipientEmail?: string; recipientPhone?: string; deliveryDate?: string } {
  const method = form.deliveryMethod
  const out: { recipientEmail?: string; recipientPhone?: string; deliveryDate?: string } = {}
  const email = form.recipientEmail.trim()
  if (method === 'email' && email) out.recipientEmail = email
  if (method === 'whatsapp' && form.recipientPhone) out.recipientPhone = form.recipientPhone
  if (method !== 'self' && method !== 'pickup' && form.scheduledDate) out.deliveryDate = form.scheduledDate
  return out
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
