import { isPromoBookableOnline } from '@/lib/promotions/quantities'
import { normalizeWeekdays } from '@/lib/promotions/visibility'
import { toPanelTreatment } from './services'
import type { OpenOptions } from './store'
import type { PanelTreatment } from './types'

// What the site's "Reservar" buttons and /reservar links open the panel with.

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * A treatment from the menu (`treatment_settings`) or a Mindbody list, as the
 * panel takes it. Both send `Price` in dollars with the ITBMS already out, the
 * same as the services route. A missing length is 0: step 4 fills it from the
 * spa's list (R2) before asking for times.
 */
export function panelTreatmentOf(s: { Id: number; Name: string; Duration?: unknown; Price?: unknown }): PanelTreatment {
  const price = num(s.Price)
  const duration = num(s.Duration)
  return {
    id: s.Id,
    name: s.Name,
    durationMinutes: duration !== null && duration > 0 ? duration : 0,
    priceCents: price !== null && price > 0 ? Math.round(price * 100) : 0,
    isAddon: false,
  }
}

/** A treatment of the spa's list by id (`/reservar?serviceId=`). */
export function treatmentById(rows: readonly PanelTreatment[], id: number): PanelTreatment | null {
  const r = rows.find((x) => x.id === id)
  return r ? toPanelTreatment(r) : null
}

export type PanelPromotion = NonNullable<OpenOptions['promotion']>

/**
 * `GET /api/promotions/[id]/with-services`'s `data` as the panel's promotion
 * mode. Null when the panel can't book it: no treatments came back (Mindbody
 * failed, none configured), the same treatment is in it twice (WhatsApp only),
 * or one of its treatment ids is missing from the treatments, since checkout's
 * reserve route refuses a promotion whose ids aren't all booked (R6).
 */
export function promotionForPanel(data: unknown, locale: string): PanelPromotion | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (typeof d.id !== 'string' || !d.id) return null
  const rawIds = Array.isArray(d.mindbody_service_ids) ? (d.mindbody_service_ids as unknown[]) : []
  const serviceIds = rawIds.map(Number)
  if (serviceIds.length === 0 || serviceIds.some((n) => !Number.isSafeInteger(n) || n <= 0)) return null
  if (!isPromoBookableOnline({ mindbody_service_ids: serviceIds })) return null

  const services = Array.isArray(d.services) ? (d.services as unknown[]) : []
  const treatments: PanelTreatment[] = []
  for (const id of serviceIds) {
    const s = services.find((x) => !!x && typeof x === 'object' && (x as { Id?: unknown }).Id === id) as
      | { Id: number; Name?: unknown; Duration?: unknown; Price?: unknown }
      | undefined
    if (!s || typeof s.Name !== 'string') return null
    treatments.push(panelTreatmentOf({ ...s, Name: s.Name }))
  }

  const es = typeof d.title_es === 'string' ? d.title_es : ''
  const en = typeof d.title_en === 'string' && d.title_en.trim() ? d.title_en : es
  // The promotion's price in dollars, before ITBMS: its treatments cost that together.
  const price = typeof d.price === 'number' || typeof d.price === 'string' ? Number(d.price) : NaN
  const priceCents = Number.isFinite(price) && price >= 0 ? Math.round(price * 100) : undefined
  // The days it may be booked on (a link-only offer, Monday to Thursday): the date step offers only those.
  const weekdays = normalizeWeekdays(d.weekdays)
  return {
    id: d.id,
    name: locale === 'en' ? en : es,
    serviceIds,
    ...(priceCents !== undefined ? { priceCents } : {}),
    ...(weekdays ? { weekdays } : {}),
    treatments,
  }
}

/** Loads a promotion for the panel; null when it can't be booked in the panel (see promotionForPanel) or the read failed. */
export async function loadPromotionForPanel(
  promotionId: string,
  locale: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PanelPromotion | null> {
  try {
    const res = await fetchImpl(`/api/promotions/${encodeURIComponent(promotionId)}/with-services`)
    if (!res.ok) return null
    const body = (await res.json().catch(() => null)) as { data?: unknown } | null
    return promotionForPanel(body?.data, locale)
  } catch {
    return null
  }
}
