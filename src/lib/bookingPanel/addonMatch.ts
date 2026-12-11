import { plainText, type ServiceRow } from './services'
import type { PanelTreatment } from './types'

/** Lower case, accents removed ("Exfoliación" → "exfoliacion"). */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** The category all `ids` share in `main` (by id), else '' (mixed, or an id not in the list). */
export function sharedCategory(ids: readonly number[], main: readonly ServiceRow[]): string {
  let shared: string | null = null
  for (const id of ids) {
    const row = main.find((r) => r.id === id)
    if (!row) return ''
    if (shared === null) shared = row.category
    else if (shared !== row.category) return ''
  }
  return shared ?? ''
}

const SUITS: Record<string, string[]> = {
  faciales: ['craneo facial', 'mascarilla'],
  masajes: ['piedras', 'masaje', 'pies', 'piernas', 'exfoliaci', 'craneo facial'],
}

/** §6.3: add-ons that suit `category` first, the rest after; each group in `addons`' own order. */
export function addonGroups(
  addons: readonly ServiceRow[],
  category: string,
): { first: ServiceRow[]; more: ServiceRow[] } {
  const words = SUITS[fold(category)]
  if (!words) return { first: [...addons], more: [] }
  const first: ServiceRow[] = []
  const more: ServiceRow[] = []
  for (const a of addons) {
    const n = fold(a.name)
    ;(words.some((w) => n.includes(w)) ? first : more).push(a)
  }
  return { first, more }
}

/** The add-on lengths offered for two, ascending, each with at least one add-on (0-minute add-ons never). */
export function couplesExtraLengths(addons: readonly ServiceRow[]): number[] {
  const set = new Set<number>()
  for (const a of addons) if (a.durationMinutes > 0) set.add(a.durationMinutes)
  return [...set].sort((a, b) => a - b)
}

const MAX_BLURB = 140

/** The first sentence of Mindbody's description as plain text, at most 140 characters (cut at a word, "…" added). '' when none. */
export function addonBlurb(html: string | null | undefined): string {
  const text = plainText(html).trim()
  if (!text) return ''
  const end = text.search(/[.!?](?=\s|$)/)
  const sentence = end >= 0 ? text.slice(0, end + 1) : text
  if (sentence.length <= MAX_BLURB) return sentence
  const cut = sentence.lastIndexOf(' ', MAX_BLURB)
  return (cut > 0 ? sentence.slice(0, cut) : sentence.slice(0, MAX_BLURB)).trimEnd() + '…'
}

/** Today's step-1 rule, lifted: the spa's add-ons, plus any chosen one the list lacks (so it can be taken off), minus any chosen treatment's id. */
export function offeredAddons(
  offered: readonly ServiceRow[],
  chosen: readonly PanelTreatment[],
  treatments: readonly PanelTreatment[],
): ServiceRow[] {
  return [
    ...offered,
    ...chosen
      .filter((a) => !offered.some((o) => o.id === a.id))
      .map((a) => ({ ...a, category: '', description: '' })),
  ].filter((a) => !treatments.some((t) => t.id === a.id))
}
