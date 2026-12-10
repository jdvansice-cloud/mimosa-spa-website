// The active promotions the panel lists first in step 1 ("Promociones"), as
// `GET /api/booking/promotions` sends them. Picking one loads it in full
// (`loadPromotionForPanel`) before the panel turns to promotion mode.

export interface PanelPromotionRow {
  id: string
  titleEs: string
  titleEn: string | null
  priceCents: number
  durationMinutes: number | null
  /** False: the same treatment twice or more, which reception books (WhatsApp). */
  bookableOnline: boolean
}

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
    rows.push({
      id: p.id,
      titleEs: p.titleEs,
      titleEn: typeof p.titleEn === 'string' && p.titleEn.trim() ? p.titleEn : null,
      priceCents: p.priceCents,
      durationMinutes: typeof p.durationMinutes === 'number' && p.durationMinutes > 0 ? p.durationMinutes : null,
      bookableOnline: p.bookableOnline !== false,
    })
  }
  return rows
}

export function promotionName(p: Pick<PanelPromotionRow, 'titleEs' | 'titleEn'>, en: boolean): string {
  return en && p.titleEn ? p.titleEn : p.titleEs
}
