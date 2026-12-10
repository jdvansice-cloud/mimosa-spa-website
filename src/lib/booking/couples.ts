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

function idNumbers(ids: unknown): number[] | null {
  if (!Array.isArray(ids)) return null
  const nums = ids.map((v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN))
  return nums.every((n) => Number.isFinite(n)) ? nums : null
}

/** A couples row the site made (MIM-, is_couples, 2 or 4 ids, one service per id, every service with a seat, both seats, the same count per seat): each seat's ids in row order, its treatment first. Null otherwise. */
export function siteCouplesSeats(row: PairRowLike | null | undefined): { booker: number[]; companion: number[] } | null {
  if (!row) return null
  if (typeof row.confirmation_number !== 'string' || !row.confirmation_number.startsWith('MIM-')) return null
  if (row.is_couples !== true) return null
  const nums = idNumbers(row.mindbody_appointment_ids)
  if (!nums || (nums.length !== 2 && nums.length !== 4)) return null
  const svc = row.services
  if (!Array.isArray(svc) || svc.length !== nums.length) return null
  const booker: number[] = []
  const companion: number[] = []
  for (let i = 0; i < nums.length; i++) {
    const seat = svc[i] && typeof svc[i] === 'object' ? (svc[i] as { seat?: unknown }).seat : undefined
    if (seat === 'booker') booker.push(nums[i])
    else if (seat === 'companion') companion.push(nums[i])
    else return null
  }
  if (booker.length === 0 || booker.length !== companion.length) return null
  return { booker, companion }
}

/** The two treatments [booker, companion] of such a row (the first id of each seat); null otherwise. */
export function sitePairIds(row: PairRowLike | null | undefined): [number, number] | null {
  const seats = siteCouplesSeats(row)
  return seats ? [seats.booker[0], seats.companion[0]] : null
}

/** What a cita link does: `required` must succeed (the asked id, then for two the other seat's treatment), `others` are attempted and only logged when they fail. Null when the row is not a confirmed MIM- row holding `askedId`. */
export function linkActions(
  row: (PairRowLike & { status?: string }) | null | undefined,
  askedId: number,
): { required: number[]; others: number[] } | null {
  if (!row) return null
  if (typeof row.confirmation_number !== 'string' || !row.confirmation_number.startsWith('MIM-')) return null
  if (row.status !== 'confirmed') return null
  const ids = idNumbers(row.mindbody_appointment_ids)
  if (!ids || !ids.includes(askedId)) return null
  const required = [askedId]
  if (row.is_couples === true) {
    const seats = siteCouplesSeats(row)
    if (!seats) return null
    const mine = seats.booker.includes(askedId) ? seats.booker : seats.companion
    const other = mine === seats.booker ? seats.companion : seats.booker
    if (mine[0] !== askedId) required.push(mine[0])
    required.push(other[0])
  }
  return { required, others: ids.filter((id) => !required.includes(id)) }
}
