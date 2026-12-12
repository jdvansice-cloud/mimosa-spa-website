// The active promotions the panel lists first in step 1 ("Promociones"), as
// `GET /api/booking/promotions` sends them. Picking one loads it in full
// (`loadPromotionForPanel`) before the panel turns to promotion mode. A
// link-only promotion is never in this list: it comes only by its id.

import { normalizeWeekdays } from '@/lib/promotions/visibility'

export interface PanelPromotionRow {
  id: string
  titleEs: string
  titleEn: string | null
  priceCents: number
  durationMinutes: number | null
  /** False: the same treatment twice or more, which reception books (WhatsApp). */
  bookableOnline: boolean
  /** The promotion's own text, plain; '' when there is none. */
  descriptionEs: string
  descriptionEn: string
  /** Its treatments by name ("Facial ×2" for a repeated one); none when not sent. */
  includes: string[]
  /** How many treatments it holds, a repeated one counted each time; never fewer than the names listed. */
  includedCount: number
  /** The days it may be booked on (getDay() numbers, 0 = Sunday); null, any day. */
  weekdays: number[] | null
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The route's answer as rows; a row without an id, a title or a price is left out. */
export function toPromotionRows(data: unknown): PanelPromotionRow[] {
  const list = (data as { promotions?: unknown } | null)?.promotions
  if (!Array.isArray(list)) return []
  const rows: PanelPromotionRow[] = []
  for (const x of list) {
    if (!x || typeof x !== 'object') continue
    const p = x as Record<string, unknown>
    if (typeof p.id !== 'string' || !p.id) continue
    if (typeof p.titleEs !== 'string' || !p.titleEs.trim()) continue
    if (typeof p.priceCents !== 'number' || !Number.isFinite(p.priceCents)) continue
    const includes = Array.isArray(p.includes) ? p.includes.map(text).filter(Boolean) : []
    const count = typeof p.includedCount === 'number' && Number.isInteger(p.includedCount) ? p.includedCount : 0
    rows.push({
      id: p.id,
      titleEs: p.titleEs,
      titleEn: typeof p.titleEn === 'string' && p.titleEn.trim() ? p.titleEn : null,
      priceCents: p.priceCents,
      durationMinutes: typeof p.durationMinutes === 'number' && p.durationMinutes > 0 ? p.durationMinutes : null,
      bookableOnline: p.bookableOnline !== false,
      descriptionEs: text(p.descriptionEs),
      descriptionEn: text(p.descriptionEn),
      includes,
      includedCount: Math.max(count, includes.length),
      weekdays: normalizeWeekdays(p.weekdays),
    })
  }
  return rows
}

export function promotionName(p: Pick<PanelPromotionRow, 'titleEs' | 'titleEn'>, en: boolean): string {
  return en && p.titleEn ? p.titleEn : p.titleEs
}

/** The promotion's text in the page's language; the Spanish one when there is no English. */
export function promotionDescription(p: Pick<PanelPromotionRow, 'descriptionEs' | 'descriptionEn'>, en: boolean): string {
  return en && p.descriptionEn ? p.descriptionEn : p.descriptionEs
}
