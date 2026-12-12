// Pure audience rules for the offer emails: who is due which email, the
// comparison group and the sending limits. No I/O. Server-only (node crypto).
import { createHash } from 'crypto'
import { normalizeEmail } from './consent'
import type { MailerFlow } from './types'

export interface VisitRow {
  client_id: string
  start_datetime: string
  status: string
}
export interface Candidate {
  clientId: string
  email: string
  firstName: string
  flow: MailerFlow
  step: number
  period: string
}
/** sentOn is a YYYY-MM-DD spa date. */
export interface RecentSend {
  email: string
  flow: MailerFlow
  sentOn: string
}

export const WINBACK_MARKS = [60, 120, 180] as const
export const CATCHUP_MAX_DAYS = 540
export const CATCHUP_DAILY_CAP = 150

const FLOW_PRIORITY: Record<MailerFlow, number> = { birthday: 0, second_visit: 1, winback: 2 }

/** Whole days from a to b (YYYY-MM-DD), timezone-proof. */
function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.slice(0, 10).split('-').map(Number)
  const [by, bm, bd] = b.slice(0, 10).split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000)
}

export function visitDates(
  visits: VisitRow[],
  today: string,
): { first: Map<string, string>; last: Map<string, string>; future: Set<string> } {
  const first = new Map<string, string>()
  const last = new Map<string, string>()
  const future = new Set<string>()
  for (const v of visits) {
    const date = v.start_datetime.slice(0, 10)
    if ((v.status === 'Completed' || v.status === 'Arrived') && date <= today) {
      const f = first.get(v.client_id)
      if (f === undefined || date < f) first.set(v.client_id, date)
      const l = last.get(v.client_id)
      if (l === undefined || date > l) last.set(v.client_id, date)
    } else if ((v.status === 'Booked' || v.status === 'Confirmed') && date > today) {
      future.add(v.client_id)
    }
  }
  return { first, last, future }
}

export function secondVisitStep(firstVisit: string, today: string): 1 | 2 | null {
  const days = daysBetween(firstVisit, today)
  if (days >= 21 && days <= 23) return 1
  if (days >= 28 && days <= 30) return 2
  return null
}

export function winbackMark(lastVisit: string, today: string, catchUp: boolean): 60 | 120 | 180 | null {
  const days = daysBetween(lastVisit, today)
  if (catchUp) {
    if (days > CATCHUP_MAX_DAYS) return null
    let found: 60 | 120 | 180 | null = null
    for (const m of WINBACK_MARKS) if (days >= m) found = m
    return found
  }
  for (const m of WINBACK_MARKS) if (days >= m && days <= m + 2) return m
  return null
}

export function isHoldout(clientId: string, flow: MailerFlow): boolean {
  const hash = createHash('sha256').update(`${flow}:${clientId}`).digest('hex')
  return parseInt(hash.slice(0, 8), 16) % 100 < 10
}

type SkipReason = 'limit_3d' | 'limit_30d' | 'same_day' | 'duplicate_email'

function key(email: string): string {
  return normalizeEmail(email) ?? email.trim().toLowerCase()
}

export function applyLimits(
  candidates: Candidate[],
  recent: RecentSend[],
  today: string,
): { send: Candidate[]; skipped: Array<{ candidate: Candidate; reason: SkipReason }> } {
  const sorted = [...candidates].sort(
    (a, b) =>
      FLOW_PRIORITY[a.flow] - FLOW_PRIORITY[b.flow] ||
      Number(a.clientId) - Number(b.clientId) ||
      (a.clientId < b.clientId ? -1 : a.clientId > b.clientId ? 1 : 0),
  )

  const sendsByEmail = new Map<string, string[]>()
  for (const r of recent) {
    const k = key(r.email)
    const list = sendsByEmail.get(k)
    if (list) list.push(r.sentOn)
    else sendsByEmail.set(k, [r.sentOn])
  }

  // First candidate seen for an address (flow priority, lowest id) holds it for the run.
  const holder = new Map<string, MailerFlow>()
  const send: Candidate[] = []
  const skipped: Array<{ candidate: Candidate; reason: SkipReason }> = []

  for (const c of sorted) {
    const k = key(c.email)
    const heldBy = holder.get(k)
    if (heldBy !== undefined) {
      skipped.push({ candidate: c, reason: heldBy === c.flow ? 'duplicate_email' : 'same_day' })
      continue
    }
    holder.set(k, c.flow)
    const dates = sendsByEmail.get(k) ?? []
    const ages = dates.map((d) => daysBetween(d, today))
    if (ages.some((a) => a >= 0 && a <= 2)) {
      skipped.push({ candidate: c, reason: 'limit_3d' })
    } else if (ages.filter((a) => a >= 0 && a < 30).length >= 4) {
      skipped.push({ candidate: c, reason: 'limit_30d' })
    } else {
      send.push(c)
    }
  }
  return { send, skipped }
}
