// Couples booking rules: two people, side-by-side treatments, paid at the spa.
// Pure functions only; no I/O.

export const COUPLES_LENGTHS = [60, 90] as const
export type CouplesLength = (typeof COUPLES_LENGTHS)[number]
export type Seat = 'booker' | 'companion'
export const MAX_PAIR_ATTEMPTS = 3

export function isCouplesLength(n: unknown): n is CouplesLength {
  return typeof n === 'number' && (COUPLES_LENGTHS as readonly number[]).includes(n)
}

/** Ordered pairs [a, b]: a free and able to do A, b free and able to do B, a !== b. Order: `free`'s order for a, then for b. */
export function couplePairs(
  free: readonly number[],
  ableA: readonly number[],
  ableB: readonly number[],
): Array<[number, number]> {
  const unique = Array.from(new Set(free))
  const a = new Set(ableA)
  const b = new Set(ableB)
  const out: Array<[number, number]> = []
  for (const x of unique) {
    if (!a.has(x)) continue
    for (const y of unique) {
      if (y !== x && b.has(y)) out.push([x, y])
    }
  }
  return out
}

/** The pairs that use none of the refused therapists, in either seat. */
export function pairsWithout(
  pairs: ReadonlyArray<[number, number]>,
  refused: ReadonlySet<number>,
): Array<[number, number]> {
  return pairs.filter(([x, y]) => !refused.has(x) && !refused.has(y))
}

/** Trimmed, inner whitespace collapsed to one space; 1–60 chars of letters (any language, with marks), space, ' ’ - . and at least one letter. Else null. */
export function companionNameOk(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length < 1 || name.length > 60) return null
  if (!/^[\p{L}\p{M} '’.-]+$/u.test(name)) return null
  if (!/\p{L}/u.test(name)) return null
  return name
}

export interface PairRowLike {
  confirmation_number: string | null
  is_couples: boolean | null
  mindbody_appointment_ids: Array<number | string> | null
  services: unknown
}

/** Both appointment ids of a pair the site made (§7), else null. */
export function sitePairIds(row: PairRowLike | null | undefined): [number, number] | null {
  if (!row) return null
  if (typeof row.confirmation_number !== 'string' || !row.confirmation_number.startsWith('MIM-')) return null
  if (row.is_couples !== true) return null
  const ids = row.mindbody_appointment_ids
  if (!Array.isArray(ids) || ids.length !== 2) return null
  const nums = ids.map((v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN))
  if (!nums.every((n) => Number.isFinite(n))) return null
  const svc = row.services
  if (!Array.isArray(svc) || svc.length !== 2) return null
  const seats = svc.map((s) => (s && typeof s === 'object' ? (s as { seat?: unknown }).seat : undefined))
  if (!(seats.includes('booker') && seats.includes('companion'))) return null
  return [nums[0], nums[1]]
}
