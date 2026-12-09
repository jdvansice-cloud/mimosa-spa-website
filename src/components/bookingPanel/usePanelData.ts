'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { createResourceCache, type Resource } from '@/lib/bookingPanel/resourceCache'
import { toServiceRows, type ServiceRow } from '@/lib/bookingPanel/services'
import { KNOWN_SPAS, toPanelSpas, type PanelSpa } from '@/lib/bookingPanel/spas'

// The panel's reads, cached for the page's life so moving between steps (or
// closing and reopening) doesn't ask Mindbody again.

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

const loadServicesKey = (key: string) => {
  loadServices(idOf(key), key.split(':')[2] as ServiceType).catch(() => {})
}
const loadLastKey = (key: string) => {
  loadLastTherapist(idOf(key)).catch(() => {})
}
const loadSpasKey = () => {
  loadSpas().catch(() => {})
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
