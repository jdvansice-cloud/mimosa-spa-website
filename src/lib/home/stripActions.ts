// What a tap on the homepage "Reserva directo" strip opens the booking panel
// with, and where its cards link while the panel is off. Pure, so the strip's
// component only wires these to the taps.
import { panelTreatmentOf, type PanelPromotion } from '@/lib/bookingPanel/entryOptions'
import type { OpenOptions } from '@/lib/bookingPanel/store'
import type { PanelChoice, PanelTreatment } from '@/lib/bookingPanel/types'
import type { NextTime } from './nextTimes'
import type { StripTreatment } from './strip'

type Spa = { id: number; name: string }

/** `GET /api/home/again`'s `again`: the treatment of the client's last visit at the spa, and that therapist while still qualified. */
export interface AgainCard {
  treatment: { id: number; name: string; durationMinutes: number; priceCents: number }
  staff: { id: number; name: string } | null
}

function panelTreatment(t: StripTreatment): PanelTreatment {
  return panelTreatmentOf({ Id: t.id, Name: t.name, Duration: t.durationMinutes, Price: t.priceCents / 100 })
}

function resumeAt(choice: Omit<PanelChoice, 'date' | 'time'>, at?: NextTime): OpenOptions {
  return { resume: at ? { choice, date: at.date, time: at.time } : { choice }, entry: 'home' }
}

/**
 * The card itself: the panel on that treatment. No spa goes in: the strip's
 * spa chip wrote the remembered spa, which the panel's spa step pre-marks.
 */
export function openForCard(t: StripTreatment): OpenOptions {
  return { treatment: panelTreatment(t), entry: 'home' }
}

/** The time chip: step 4 with that treatment, spa, day and time, any therapist. */
export function openForTime(t: StripTreatment, spa: Spa, at: NextTime): OpenOptions {
  return resumeAt({ location: spa, treatments: [panelTreatment(t)], addons: [], staff: null }, at)
}

/** "Ver horarios" (no time in the next days): step 4 with that treatment and spa, no day chosen. */
export function openForSeeTimes(t: StripTreatment, spa: Spa): OpenOptions {
  return resumeAt({ location: spa, treatments: [panelTreatment(t)], addons: [], staff: null })
}

/** A promotion's time chip: step 4 in promotion mode with all its treatments, that day and time. */
export function openForPromotionTime(p: PanelPromotion, spa: Spa, at: NextTime): OpenOptions {
  const { treatments, ...promotion } = p
  return resumeAt({ location: spa, treatments, addons: [], staff: null, promotion }, at)
}

/** A promotion's "Ver horarios": step 4 in promotion mode with all its treatments and that spa, no day chosen. */
export function openForPromotionSeeTimes(p: PanelPromotion, spa: Spa): OpenOptions {
  const { treatments, ...promotion } = p
  return resumeAt({ location: spa, treatments, addons: [], staff: null, promotion })
}

/** "Reservar de nuevo": step 4 on last visit's treatment and therapist at that spa, no day chosen. */
export function openForAgain(a: AgainCard, spa: Spa): OpenOptions {
  return resumeAt({
    location: spa,
    treatments: [{ ...a.treatment, isAddon: false }],
    addons: [],
    staff: a.staff ? { ...a.staff, imageUrl: null } : null,
  })
}

/** Where a card links while the booking panel is off, as the menu's buttons do. */
export function reservarHref(
  locale: string,
  card: { kind: 'treatment'; id: number } | { kind: 'promotion'; id: string },
): string {
  return card.kind === 'treatment'
    ? `/${locale}/reservar?serviceId=${card.id}`
    : `/${locale}/reservar?promotionId=${encodeURIComponent(card.id)}`
}

/**
 * The cards the spa offers, in their order; all of them while its list is not
 * known (`null`). A list that offers none of them is a bad answer, not a real
 * gap (both spas serve the same treatments): all stay, as the panel's
 * `spasOffering` keeps every spa.
 */
export function visibleCards<T extends { id: number }>(cards: T[], offered: number[] | null): T[] {
  if (offered === null) return cards
  const kept = cards.filter((c) => offered.includes(c.id))
  return kept.length > 0 ? kept : cards
}

/** A card's price, tax-exclusive and in whole dollars exactly as the menu writes it: "$109", "$85". */
export function stripPrice(cents: number): string {
  return `$${(cents / 100).toFixed(0)}`
}

/**
 * A card's name without the length its meta line already shows ("Day Spa - 150 min"
 * over "150 min · $169" reads "Day Spa"). A length that differs from the one shown,
 * or a name that is only a length, stays as Mindbody has it.
 */
export function cardName(name: string, minutes: number | null): string {
  if (!minutes || minutes <= 0) return name
  const m = name.match(/^(.*?)\s*(?:[-–(]\s*)?(\d+)\s*min\.?\)?\s*$/i)
  if (!m || Number(m[2]) !== minutes || !m[1].trim()) return name
  return m[1].trim()
}
