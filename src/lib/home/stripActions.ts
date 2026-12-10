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

/** The cards the spa offers, in their order; all of them while its list is not known (`null`). */
export function visibleCards<T extends { id: number }>(cards: T[], offered: number[] | null): T[] {
  return offered === null ? cards : cards.filter((c) => offered.includes(c.id))
}

/** A card's price, tax-exclusive like the menu: "$109", "$84.53". */
export function stripPrice(cents: number): string {
  return `$${cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)}`
}
