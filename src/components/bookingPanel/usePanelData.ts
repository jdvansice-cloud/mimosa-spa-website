'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { getClient } from '@/lib/supabase/client'
import {
  availabilityQuery,
  durationFill,
  toAvailabilityDays,
  type AvailabilityQuery,
  type ListState,
} from '@/lib/bookingPanel/availability'
import { createResourceCache, type Resource } from '@/lib/bookingPanel/resourceCache'
import { toServiceRows, type ServiceRow } from '@/lib/bookingPanel/services'
import { toPromotionRows, type PanelPromotionRow } from '@/lib/bookingPanel/promotionList'
import { KNOWN_SPAS, toPanelSpas, type PanelSpa } from '@/lib/bookingPanel/spas'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { STAFF_QUERY_MAX_IDS, toPanelStaffList } from '@/lib/bookingPanel/therapistStep'
import { toRecommendedIds } from '@/lib/bookingPanel/treatmentStep'
import type { AvailabilityDay, PanelStaff } from '@/lib/bookingPanel/types'

// The panel's reads, cached for the page's life so moving between steps (or
// closing and reopening) doesn't ask Mindbody again. Availability is the
// exception: it is dropped at each opening (`forgetAvailability`), since free
// times change while the page stays open.

export type ServiceType = 'main' | 'addons'
export interface LastTherapist {
  staffId: number
  staffName: string
}

const cache = createResourceCache()

const servicesKey = (locationId: number, type: ServiceType) => `services:${locationId}:${type}`
const lastKey = (locationId: number) => `last:${locationId}`
const idOf = (key: string) => Number(key.split(':')[1])

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.json()
}

/** One spa's treatments (`main`) or add-ons, as panel rows. Rejects when the read fails. */
export function loadServices(locationId: number, type: ServiceType): Promise<ServiceRow[]> {
  return cache.load(servicesKey(locationId, type), async () => {
    const data = (await getJson(`/api/mindbody/services?locationId=${locationId}&type=${type}`)) as {
      services?: unknown
    }
    return toServiceRows(data?.services, type === 'addons')
  })
}

function loadLastTherapist(locationId: number): Promise<LastTherapist | null> {
  return cache.load(lastKey(locationId), async () => {
    try {
      const data = (await getJson(`/api/booking/last-therapist?locationId=${locationId}`)) as {
        staff?: { staffId?: unknown; staffName?: unknown } | null
      }
      const s = data?.staff
      return s && typeof s.staffId === 'number' && typeof s.staffName === 'string'
        ? { staffId: s.staffId, staffName: s.staffName }
        : null
    } catch {
      return null // the route answers "nobody" on any failure; so does the panel
    }
  })
}

function loadSpas(): Promise<PanelSpa[]> {
  return cache.load('spas', async () => {
    try {
      const data = (await getJson('/api/mindbody/locations')) as { locations?: unknown }
      return toPanelSpas(data?.locations)
    } catch {
      return [...KNOWN_SPAS]
    }
  })
}

const PROMOTIONS = 'promotions'
function loadPromotions(): Promise<PanelPromotionRow[]> {
  return cache.load(PROMOTIONS, async () => toPromotionRows(await getJson('/api/booking/promotions')))
}

const RECOMMENDED = 'recommended'
function loadRecommended(): Promise<number[]> {
  return cache.load(RECOMMENDED, async () => toRecommendedIds(await getJson('/api/booking/recommended')))
}

// The same `{ ids }` answer as the recommended route's.
const COUPLES = 'couples'
export function loadCouplesTreatments(): Promise<number[]> {
  return cache.load(COUPLES, async () => toRecommendedIds(await getJson('/api/booking/couples-treatments')))
}

const loadServicesKey = (key: string) => {
  loadServices(idOf(key), key.split(':')[2] as ServiceType).catch(() => {})
}
const loadLastKey = (key: string) => {
  loadLastTherapist(idOf(key)).catch(() => {})
}
const loadSpasKey = () => {
  loadSpas().catch(() => {})
}
const loadPromotionsKey = () => {
  loadPromotions().catch(() => {})
}
const loadRecommendedKey = () => {
  loadRecommended().catch(() => {})
}
const loadCouplesKey = () => {
  loadCouplesTreatments().catch(() => {})
}

/**
 * Load every listed key (joined by '|') that has no entry yet: on mount, and
 * again after a `forget` (sign-in, retry). A failed key keeps its error entry
 * until retried, so a read that keeps failing is never asked in a loop.
 */
function useLoadMissing(keys: string, load: (key: string) => void) {
  const snap = useSyncExternalStore(cache.subscribe, cache.snapshot, cache.snapshot)
  useEffect(() => {
    for (const key of keys.split('|')) if (key && !snap.has(key)) load(key)
  }, [snap, keys, load])
  return snap
}

/**
 * Each listed spa's services of one type: undefined while loading (or, with
 * `fetchMissing` false, not read yet), `{ status: 'error' }` on failure.
 */
export function useServiceLists(
  locationIds: readonly number[],
  type: ServiceType,
  fetchMissing = true,
): Record<number, Resource<ServiceRow[]> | undefined> {
  const keys = locationIds.map((id) => servicesKey(id, type)).join('|')
  const snap = useLoadMissing(fetchMissing ? keys : '', loadServicesKey)
  return useMemo(() => {
    const out: Record<number, Resource<ServiceRow[]> | undefined> = {}
    for (const key of keys.split('|')) {
      if (key) out[idOf(key)] = snap.get(key) as Resource<ServiceRow[]> | undefined
    }
    return out
  }, [snap, keys])
}

export function useServices(locationId: number, type: ServiceType): Resource<ServiceRow[]> | undefined {
  return useServiceLists([locationId], type)[locationId]
}

/** Ask again for a list that failed (the mounted hooks reload it). */
export function retryServices(locationId: number, type: ServiceType): void {
  cache.forget(servicesKey(locationId, type))
}

/**
 * The active promotions, step 1's first group: undefined while loading (or
 * while `wanted` is false and they were never read), `{ status: 'error' }`
 * when the read failed (the group is then left out; treatments still show).
 */
export function usePromotions(wanted: boolean): Resource<PanelPromotionRow[]> | undefined {
  const snap = useLoadMissing(wanted ? PROMOTIONS : '', loadPromotionsKey)
  return snap.get(PROMOTIONS) as Resource<PanelPromotionRow[]> | undefined
}

/**
 * The ids of the treatments starred as recommended, step 1's "Nuestras
 * recomendaciones": undefined while loading (or while `wanted` is false and
 * they were never read), `{ status: 'error' }` when the read failed (the
 * section is then left out; promotions and categories still show).
 */
export function useRecommended(wanted: boolean): Resource<number[]> | undefined {
  const snap = useLoadMissing(wanted ? RECOMMENDED : '', loadRecommendedKey)
  return snap.get(RECOMMENDED) as Resource<number[]> | undefined
}

/**
 * The ids of the treatments ticked "Disponible en pareja", for the "Para mí /
 * Para dos" switch and the couples screen: undefined while loading (or while
 * `wanted` is false and they were never read), `{ status: 'error' }` when the
 * read failed (no switch then; the couples screen offers a retry).
 */
export function useCouplesTreatments(wanted: boolean): Resource<number[]> | undefined {
  const snap = useLoadMissing(wanted ? COUPLES : '', loadCouplesKey)
  return snap.get(COUPLES) as Resource<number[]> | undefined
}

/** Ask again for the ticked treatments after a failed read (the mounted hooks reload them). */
export function retryCouplesTreatments(): void {
  cache.forget(COUPLES)
}

/** The bookable spas; undefined while loading (never fails: falls back to the known two). */
export function useSpas(): PanelSpa[] | undefined {
  const snap = useLoadMissing('spas', loadSpasKey)
  const r = snap.get('spas') as Resource<PanelSpa[]> | undefined
  return r?.status === 'ok' ? r.value : undefined
}

/** Last time's therapist per spa: undefined while loading, null for nobody (or signed out). */
export function useLastTherapists(
  locationIds: readonly number[],
): Record<number, LastTherapist | null | undefined> {
  const keys = locationIds.map(lastKey).join('|')
  const snap = useLoadMissing(keys, loadLastKey)
  return useMemo(() => {
    const out: Record<number, LastTherapist | null | undefined> = {}
    for (const key of keys.split('|')) {
      if (!key) continue
      const r = snap.get(key) as Resource<LastTherapist | null> | undefined
      out[idOf(key)] = r?.status === 'ok' ? r.value : undefined
    }
    return out
  }, [snap, keys])
}

/** After signing in inside the panel (Task 9): ask for last time's therapist again. */
export function forgetLastTherapists(): void {
  cache.forget('last:')
}

// ——— Steps 3 and 4 ———

export interface SignedIn {
  clientId: number
  /** Known only after signing in inside the panel (SignIn gives it). */
  name?: string
}

const ME = 'me'

/** The client linked to the open session, as the server says; null for nobody. Never fails. */
async function readSignedIn(): Promise<SignedIn | null> {
  try {
    const {
      data: { session },
    } = await getClient().auth.getSession()
    if (!session?.user) return null // no session: no need to ask the server
    const res = await fetch('/api/portal/client-id')
    if (!res.ok) return null
    const data = (await res.json()) as { clientId?: unknown }
    return typeof data?.clientId === 'number' ? { clientId: data.clientId } : null
  } catch {
    return null
  }
}

const loadMeKey = () => {
  cache.load(ME, readSignedIn).catch(() => {})
}

/** Who is booking: undefined while checking, null without a session. */
export function useSignedIn(): SignedIn | null | undefined {
  const snap = useLoadMissing(ME, loadMeKey)
  const r = snap.get(ME) as Resource<SignedIn | null> | undefined
  return r?.status === 'ok' ? r.value : undefined
}

/** After the panel's SignIn: remember who it is and ask for last time's therapist again (R9). */
export function markSignedIn(clientId: number, name?: string): void {
  cache.set<SignedIn>(ME, name ? { clientId, name } : { clientId })
  forgetLastTherapists()
}

const staffKey = (locationId: number, ids: readonly number[]) => `staff:${locationId}:${ids.join(',')}`

const loadStaffKey = (key: string) => {
  const [, locationId, ids] = key.split(':')
  cache
    .load(key, async () =>
      toPanelStaffList(await getJson(`/api/booking/therapists?locationId=${locationId}&sessionTypeIds=${ids}`)),
    )
    .catch(() => {})
}

const NOBODY: Resource<PanelStaff[]> = { status: 'ok', value: [] }

/**
 * The therapists who can do all of `ids` at the spa: undefined while loading.
 * Past the route's limit of ids nobody is listed (the client takes "El mejor horario").
 */
export function useTherapists(locationId: number | null, ids: readonly number[]): Resource<PanelStaff[]> | undefined {
  const tooMany = ids.length === 0 || ids.length > STAFF_QUERY_MAX_IDS
  const key = locationId === null || tooMany ? '' : staffKey(locationId, ids)
  const snap = useLoadMissing(key, loadStaffKey)
  if (locationId !== null && tooMany) return NOBODY
  return key ? (snap.get(key) as Resource<PanelStaff[]> | undefined) : undefined
}

export function retryTherapists(locationId: number, ids: readonly number[]): void {
  cache.forget(staffKey(locationId, ids))
}

const availPrefix = (q: AvailabilityQuery) => `avail:${q.locationId}:${q.serviceIds.join(',')}:${q.minutes}:`
const availKey = (q: AvailabilityQuery, start: string, end: string) => `${availPrefix(q)}${start}:${end}`

const loadAvailabilityKey = (key: string) => {
  const [, locationId, serviceIds, duration, startDate, endDate] = key.split(':')
  const params = new URLSearchParams({ locationId, serviceIds, startDate, endDate, duration })
  cache
    .load(key, async () => toAvailabilityDays(await getJson(`/api/mindbody/availability?${params}`)))
    .catch(() => {})
}

/** One page of days (start to end, both included): undefined while loading or while there is no query. */
export function useAvailabilityWeek(
  q: AvailabilityQuery | null,
  start: string,
  end: string,
): Resource<AvailabilityDay[]> | undefined {
  const key = q ? availKey(q, start, end) : ''
  const snap = useLoadMissing(key, loadAvailabilityKey)
  return key ? (snap.get(key) as Resource<AvailabilityDay[]> | undefined) : undefined
}

/** Every page loaded so far for this appointment, as one list of days ("the loaded availability"). */
export function useLoadedAvailability(q: AvailabilityQuery | null): AvailabilityDay[] {
  const snap = useSyncExternalStore(cache.subscribe, cache.snapshot, cache.snapshot)
  const prefix = q ? availPrefix(q) : ''
  return useMemo(() => {
    if (!prefix) return []
    const days: AvailabilityDay[] = []
    for (const [key, r] of snap) {
      if (key.startsWith(prefix) && r.status === 'ok') days.push(...(r.value as AvailabilityDay[]))
    }
    return days
  }, [snap, prefix])
}

export function retryAvailability(q: AvailabilityQuery | null, start: string, end: string): void {
  if (q) cache.forget(availKey(q, start, end))
}

/** Free times change: each opening of the panel asks again. */
export function forgetAvailability(): void {
  cache.forget('avail:')
}

/**
 * Each opening asks again who is signed in and for last time's therapist:
 * the client may have signed in (or out) at checkout since the panel last read them.
 */
export function forgetSignedIn(): void {
  cache.forget(ME)
  forgetLastTherapists()
}

export interface AppointmentQuery {
  /** The availability question; null while minutes are being filled, or when they can't be (`failed`). */
  query: AvailabilityQuery | null
  /** Some minutes can't be known (a spa list failed or lacks an id): show the error, never a short total. */
  failed: boolean
  /** Read the spa lists again. */
  retry(): void
}

const listState = (r: Resource<ServiceRow[]> | undefined): ListState =>
  r === undefined ? 'loading' : r.status === 'error' ? 'error' : r.value

/**
 * The appointment's availability question once every item's minutes are
 * known. R2: a choice reopened from a bag saved before the panel can carry 0
 * minutes; they are filled from the spa's lists by id (written back to the
 * panel, so the bag gets them too) before availability is asked. An item the
 * lists can't account for fails the step instead of asking with a short total.
 */
export function useAppointmentQuery(): AppointmentQuery {
  const locationId = useBookingPanel((s) => s.location?.id ?? null)
  const treatments = useBookingPanel((s) => s.treatments)
  const addons = useBookingPanel((s) => s.addons)
  // Only the list that can fill a gap is read (an add-on may truly take 0 minutes).
  const missingMain = treatments.some((x) => x.durationMinutes <= 0)
  const missingAddon = addons.some((x) => x.durationMinutes <= 0)
  const spa = locationId !== null ? [locationId] : []
  const main = useServiceLists(missingMain ? spa : [], 'main')[locationId ?? -1]
  const extra = useServiceLists(missingAddon ? spa : [], 'addons')[locationId ?? -1]

  const t = durationFill(treatments, listState(main))
  const a = durationFill(addons, listState(extra))
  const filledT = t.status === 'ready' ? t.items : null
  const filledA = a.status === 'ready' ? a.items : null
  const pending = filledT !== null && filledA !== null && (filledT !== treatments || filledA !== addons)

  useEffect(() => {
    if (!pending) return
    const s = useBookingPanel.getState()
    const nt = durationFill(s.treatments, listState(main))
    const na = durationFill(s.addons, listState(extra))
    if (nt.status === 'ready' && na.status === 'ready') {
      useBookingPanel.setState({ treatments: nt.items, addons: na.items })
    }
  }, [pending, main, extra])

  // Ask only once every minute is known and written back.
  const ready = filledT !== null && filledA !== null && !pending
  const query = ready ? availabilityQuery(locationId, treatments, addons) : null
  return {
    query,
    failed: t.status === 'unknown' || a.status === 'unknown' || (ready && query === null),
    retry: () => {
      if (locationId === null) return
      if (missingMain) retryServices(locationId, 'main')
      if (missingAddon) retryServices(locationId, 'addons')
    },
  }
}
