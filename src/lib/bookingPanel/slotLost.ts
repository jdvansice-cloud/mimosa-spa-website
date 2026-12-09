import type { BagSession } from '@/lib/bag/store'

/**
 * "That time was just taken" belongs to the appointment it was raised on: the
 * bag's appointment object as it was written. Any new write by the panel
 * ("Elige otra hora", then "Agregar a la bolsa") is a new object, so the flag
 * clears even when the client picks the very same spa, time, therapist and
 * treatments again (they may have been freed since).
 */
export function slotLostFor(lostOn: BagSession | null, session: BagSession | null): boolean {
  return lostOn !== null && lostOn === session
}
