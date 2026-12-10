import { couplesEligible } from './couplesStep'
import type { Resource } from './resourceCache'
import type { ServiceRow } from './services'

/**
 * A couples appointment whose treatment is no longer ticked for two (or no longer
 * 60/90 minutes): which of the two picks is stale, so the panel can go back to the
 * couples screen instead of offering times that the reservation would refuse
 * (spec section 6.5). Null while either list is loading or failed (nothing moves
 * on a read that is not in), or when every pick is still eligible.
 */
export function couplesStalePicks(i: {
  mine: { id: number } | null
  companion: { id: number } | null
  main: Resource<ServiceRow[]> | undefined
  ticked: Resource<number[]> | undefined
}): { mine: boolean; companion: boolean } | null {
  if (i.main?.status !== 'ok' || i.ticked?.status !== 'ok') return null
  const eligible = new Set(couplesEligible(i.main.value, i.ticked.value).map((r) => r.id))
  const mine = !!i.mine && !eligible.has(i.mine.id)
  const companion = !!i.companion && !eligible.has(i.companion.id)
  return mine || companion ? { mine, companion } : null
}
