// Link-only promotions and the days a promotion is offered on (migration
// 20261212_mailer.sql: `promotions.hidden`, `promotions.weekdays`).
//
// A hidden promotion is never listed anywhere on the site; it is reached only
// by its id, from an email's link (`/reservar?promotionId=`). `weekdays` holds
// the JavaScript getDay() numbers it may be booked on (0 = Sunday); null is any
// day. Until the migration has been run neither field exists: every row then
// reads as visible and bookable any day, exactly as before.

/** Listed on the site: anything but a promotion marked link-only. A row without the field is listed. */
export function isListedPromotion(row: { hidden?: unknown }): boolean {
  return row.hidden !== true
}

const isDay = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6

/**
 * A stored `weekdays` as the site reads it: the days 0–6, once each, in order.
 * Anything else is dropped; no day left (or no list) is any day, null, so a
 * promotion is never closed on every day by a bad value. All seven days is
 * any day too: null, the one way to say it (no "Lunes a domingo" label, and
 * the admin's boxes read back as "Ninguno marcado: cualquier día").
 */
export function normalizeWeekdays(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null
  const days = [...new Set(v.filter(isDay))].sort((a, b) => a - b)
  return days.length > 0 && days.length < 7 ? days : null
}

export type VisibilityFields = { hidden?: boolean; weekdays?: number[] | null }

/**
 * The two fields as the admin route takes them from a request body: each only
 * when it is there. `hidden` must be a boolean; `weekdays` null or a list of
 * whole numbers 0–6 (deduped and sorted, an empty list or all seven is null). Anything else
 * is refused, never guessed.
 */
export function parsePromotionVisibility(
  body: Record<string, unknown>,
): { ok: true; fields: VisibilityFields } | { ok: false; error: string } {
  const fields: VisibilityFields = {}
  if ('hidden' in body) {
    if (typeof body.hidden !== 'boolean') return { ok: false, error: 'hidden debe ser verdadero o falso' }
    fields.hidden = body.hidden
  }
  if ('weekdays' in body) {
    const w = body.weekdays
    if (w !== null && !(Array.isArray(w) && w.every(isDay))) {
      return { ok: false, error: 'weekdays debe ser una lista de días del 0 (domingo) al 6 (sábado)' }
    }
    fields.weekdays = normalizeWeekdays(w)
  }
  return { ok: true, fields }
}

/**
 * What the admin page sends for the two fields on save: a field only when it
 * differs from its default (hidden false, weekdays null), or when the stored
 * promotion has it set (so an edit back to the default undoes it). An ordinary
 * promotion then sends neither, and saving it works before the migration runs.
 */
export function visibilityPayload(
  form: { hidden: boolean; weekdays: number[] },
  stored: { hidden?: boolean | null; weekdays?: number[] | null } | null,
): VisibilityFields {
  const out: VisibilityFields = {}
  const weekdays = normalizeWeekdays(form.weekdays)
  if (form.hidden || stored?.hidden === true) out.hidden = form.hidden
  if (weekdays !== null || normalizeWeekdays(stored?.weekdays) !== null) out.weekdays = weekdays
  return out
}
