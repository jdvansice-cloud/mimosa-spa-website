import { lengthOptions, lengthStem } from './lengths'
import type { ServiceRow } from './services'
import { appointmentPrice, promotionSplit } from '@/lib/bag/appointmentPrice'
import type { PanelChoice, PanelTreatment } from './types'

const MINUTES_SUFFIX = /\s*(\(|-)?\s*\d+\s*min\)?\s*$/i

/** "Mimosa Relax - 60 min" -> "Mimosa Relax": the card names the treatment, the buttons its length. */
export function displayName(name: string): string {
  const short = name.replace(MINUTES_SUFFIX, '').trim()
  return short || name
}

/** The lengths to offer for a chosen treatment: its group from `all`, never without itself. */
export function lengthChoices(t: PanelTreatment, all: PanelTreatment[]): PanelTreatment[] {
  const options = lengthOptions(t, all)
  if (options.some((o) => o.id === t.id)) return options
  return [...options, t].sort((a, b) => a.durationMinutes - b.durationMinutes)
}

/**
 * Step 1 in promotion mode: the promotion's own treatments (listed under it,
 * without prices) and any extra one added with "Añadir a esa cita" (an
 * ordinary priced, removable treatment). Without a promotion, or when one of
 * its treatments is missing, every treatment is ordinary.
 */
export function promotionTreatments(
  treatments: PanelTreatment[],
  promotion: PanelChoice['promotion'] | null | undefined,
): { included: PanelTreatment[]; extras: PanelTreatment[] } {
  const split = promotion ? promotionSplit(treatments, promotion.serviceIds) : null
  return split ? { included: split.included, extras: split.others } : { included: [], extras: treatments }
}

/** The footer's total minutes and tax-exclusive price (display only; the server prices the order). */
export function panelTotals(
  treatments: PanelTreatment[],
  addons: PanelTreatment[],
  promotion?: PanelChoice['promotion'] | null,
): { minutes: number; priceCents: number } {
  const all = [...treatments, ...addons]
  return {
    minutes: all.reduce((sum, x) => sum + x.durationMinutes, 0),
    // A promotion's treatments at its price, the rest at their own (appointmentPrice).
    priceCents: appointmentPrice(all, promotion).subtotalCents,
  }
}

/**
 * Step 1's list of other treatments: one row per treatment (its shortest length; the card
 * then offers the others), without the treatments already chosen in any length.
 */
export function addableTreatments(main: ServiceRow[], chosen: PanelTreatment[]): ServiceRow[] {
  const taken = new Set(chosen.map((x) => lengthStem(x.name)))
  const shortest = new Map<string, ServiceRow>()
  for (const r of main) {
    const stem = lengthStem(r.name)
    if (taken.has(stem)) continue
    const seen = shortest.get(stem)
    if (!seen || r.durationMinutes < seen.durationMinutes) shortest.set(stem, r)
  }
  const keep = new Set(shortest.values())
  return main.filter((r) => keep.has(r))
}

/** Rows grouped by category, in the order the categories first appear. */
/** The owner's order (Dec 9 2026): Faciales, Masajes, then the packages. */
const CATEGORY_ORDER = ['Faciales', 'Masajes', 'Rituales Mimosa']

/** Rows grouped by category: the owner's order first, any other category after, first seen first. */
export function byCategory(rows: ServiceRow[]): { category: string; rows: ServiceRow[] }[] {
  const groups = new Map<string, ServiceRow[]>()
  for (const r of rows) {
    const list = groups.get(r.category)
    if (list) list.push(r)
    else groups.set(r.category, [r])
  }
  const rank = (category: string) => {
    const i = CATEGORY_ORDER.indexOf(category)
    return i === -1 ? CATEGORY_ORDER.length : i
  }
  // Array sort is stable: categories outside the order keep their first-seen order.
  return [...groups]
    .map(([category, list]) => ({ category, rows: list }))
    .sort((a, b) => rank(a.category) - rank(b.category))
}

/**
 * Step 1's "Nuestras recomendaciones": the starred treatments the spa lists, each in the
 * length starred, highest price first (the spa list's order among equal prices). Never an
 * add-on, never a treatment already chosen in any length.
 */
export function recommendedRows(main: ServiceRow[], ids: readonly number[], chosen: PanelTreatment[]): ServiceRow[] {
  const starred = new Set(ids)
  const taken = new Set(chosen.map((x) => lengthStem(x.name)))
  return main
    .filter((r) => !r.isAddon && starred.has(r.id) && !taken.has(lengthStem(r.name)))
    .sort((a, b) => b.priceCents - a.priceCents) // stable: equal prices keep the list's order
}

const KINDS = new Map<string, readonly [es: string, en: string]>([
  ['Masajes', ['Masaje', 'Massage']],
  ['Faciales', ['Facial', 'Facial']],
  ['Rituales Mimosa', ['Ritual', 'Ritual']],
  ['Paquetes de Masajes', ['Ritual', 'Ritual']],
])

/** "Masaje" / "Facial" / "Ritual" on the tile of a mixed list; null for any other category. */
export function kindLabel(category: string, en: boolean): string | null {
  const kind = KINDS.get(category)
  return kind ? kind[en ? 1 : 0] : null
}

/**
 * What a category tile says of its treatment: every length offered (shortest first, each
 * once) and whether its price is a "from" price, which it is with more than one length.
 */
export function tileOffer(row: ServiceRow, all: PanelTreatment[]): { minutes: number[]; from: boolean } {
  const lengths = lengthChoices(row, all)
  const minutes = [...new Set(lengths.map((l) => l.durationMinutes).filter((m) => m > 0))].sort((a, b) => a - b)
  return { minutes, from: lengths.length > 1 }
}

/** "60 · 90 min"; "60 min"; '' when no length is known. */
export function minutesLabel(minutes: readonly number[]): string {
  return minutes.length > 0 ? `${minutes.join(' · ')} min` : ''
}

export type SectionKind = 'promotions' | 'recommended' | 'category'

/** The line under a section's name: how many it lists. */
export function countLabel(kind: SectionKind, n: number, en: boolean): string {
  const one = n === 1
  if (kind === 'promotions') {
    return en ? `${n} special offer${one ? '' : 's'}` : `${n} ${one ? 'oferta especial' : 'ofertas especiales'}`
  }
  if (kind === 'recommended') {
    return en
      ? `${n} featured treatment${one ? '' : 's'}`
      : `${n} ${one ? 'tratamiento destacado' : 'tratamientos destacados'}`
  }
  return en ? `${n} treatment${one ? '' : 's'}` : `${n} ${one ? 'tratamiento' : 'tratamientos'}`
}

/** The open sections after a tap on one: `key` added, or taken out. */
export function toggled(open: readonly string[], key: string): string[] {
  return open.includes(key) ? open.filter((k) => k !== key) : [...open, key]
}

/** `GET /api/booking/recommended`'s answer as ids, in the order sent; none when it has no list. */
export function toRecommendedIds(data: unknown): number[] {
  const ids = (data as { ids?: unknown } | null)?.ids
  return Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x)) : []
}

/** A promotion card's toggle: "Ver 5 tratamientos incluidos", or the offer to hide them once they show. */
export function includesLabel(n: number, open: boolean, en: boolean): string {
  if (open) return en ? 'Hide the treatments included' : 'Ocultar los tratamientos incluidos'
  if (en) return `See the ${n} treatment${n === 1 ? '' : 's'} included`
  return n === 1 ? 'Ver 1 tratamiento incluido' : `Ver ${n} tratamientos incluidos`
}
