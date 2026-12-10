import { couplesEligible } from './couplesStep'
import type { Resource } from './resourceCache'
import type { ServiceRow } from './services'

type Pick = { id: number; durationMinutes: number }

/**
 * A couples appointment whose choice no longer holds: which picks are stale, so the
 * panel can go back to the step that owns them instead of offering times that the
 * reservation would refuse (spec section 6.5). A treatment is stale when it is no
 * longer ticked for two, no longer 60/90, or its catalogue minutes moved (same id,
 * 60 -> 90). The add-ons are stale when one is missing from the spa's add-on list,
 * its minutes moved, or the two differ. Null while a list it needs is loading or
 * failed (nothing moves on a read that is not in; the add-on list is read only when
 * an add-on is chosen), or when nothing is stale.
 */
export function couplesStalePicks(i: {
  mine: Pick | null
  companion: Pick | null
  mineAddon: Pick | null
  companionAddon: Pick | null
  main: Resource<ServiceRow[]> | undefined
  addons: Resource<ServiceRow[]> | undefined
  ticked: Resource<number[]> | undefined
}): { mine: boolean; companion: boolean; addons: boolean } | null {
  if (i.main?.status !== 'ok' || i.ticked?.status !== 'ok') return null
  const chosen = [i.mineAddon, i.companionAddon].filter((a): a is Pick => !!a)
  if (chosen.length > 0 && i.addons?.status !== 'ok') return null
  const mainRows = i.main.value
  const eligible = new Set(couplesEligible(mainRows, i.ticked.value).map((r) => r.id))
  const moved = (p: Pick, rows: ServiceRow[]) => rows.find((r) => r.id === p.id)?.durationMinutes !== p.durationMinutes
  const treatmentStale = (p: Pick | null) => !!p && (!eligible.has(p.id) || moved(p, mainRows))
  const mine = treatmentStale(i.mine)
  const companion = treatmentStale(i.companion)
  const list = i.addons?.status === 'ok' ? i.addons.value : []
  const addons =
    chosen.some((a) => moved(a, list)) || (chosen.length === 2 && chosen[0].durationMinutes !== chosen[1].durationMinutes)
  return mine || companion || addons ? { mine, companion, addons } : null
}
