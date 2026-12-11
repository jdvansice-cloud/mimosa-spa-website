import type { PanelChoice } from './types'

/** Where the last spa picked in the panel is remembered (`localStorage`). */
export const PANEL_SPA_KEY = 'mimosa-panel-spa'

export interface PanelSpa {
  id: number
  name: string
  /** Key under `home.locations` for the address, as the homepage reads it. */
  messageKey: 'costaDelEste' | 'sanFrancisco'
}

/**
 * The spas the panel books, with the homepage's id → message mapping
 * (LocationsSection: 1 = costaDelEste, 2 = sanFrancisco) and the names
 * `/api/mindbody/locations` gives them.
 */
export const KNOWN_SPAS: readonly PanelSpa[] = [
  { id: 1, name: 'Costa del Este', messageKey: 'costaDelEste' },
  { id: 2, name: 'San Francisco', messageKey: 'sanFrancisco' },
]

/** Costa del Este: whose add-ons step 1 shows on a first visit. */
export const DEFAULT_SPA_ID = 1

const known = (id: number) => KNOWN_SPAS.find((s) => s.id === id)

/**
 * The `/api/mindbody/locations` list (the one LocationPills shows) as panel spas:
 * only the spas with an address on the homepage, the route's names. The known
 * spas when the answer can't be used, so the step never comes up empty.
 */
export function toPanelSpas(locations: unknown): PanelSpa[] {
  if (!Array.isArray(locations)) return [...KNOWN_SPAS]
  const spas: PanelSpa[] = []
  for (const l of locations) {
    const o = (l ?? {}) as Record<string, unknown>
    const spa = typeof o.Id === 'number' ? known(o.Id) : undefined
    if (!spa || spas.some((s) => s.id === spa.id)) continue
    spas.push({ ...spa, name: typeof o.Name === 'string' && o.Name.trim() ? o.Name.trim() : spa.name })
  }
  return spas.length ? spas.sort((a, b) => a.id - b.id) : [...KNOWN_SPAS]
}

export function parseRememberedSpa(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  return known(Number(raw)) ? Number(raw) : null
}

export function readRememberedSpa(): number | null {
  try {
    return typeof window === 'undefined' ? null : parseRememberedSpa(window.localStorage.getItem(PANEL_SPA_KEY))
  } catch {
    return null
  }
}

export function rememberSpa(id: number): void {
  try {
    window.localStorage.setItem(PANEL_SPA_KEY, String(id))
  } catch {
    // private mode: nothing remembered, nothing broken
  }
}

/** Whose add-on list step 1 shows: the chosen spa, else the remembered one, else Costa del Este. */
export function addonSpaId(locationId: number | null, remembered: number | null): number {
  return locationId ?? remembered ?? DEFAULT_SPA_ID
}

/**
 * Only spas that offer every chosen treatment. A spa whose list isn't known yet
 * (loading, failed) stays; if none would stay, all do (both spas serve the same
 * treatments today, so that would mean a bad answer, not a real gap).
 */
export function spasOffering<S extends { id: number }>(
  spas: readonly S[],
  treatmentIds: number[],
  offeredBySpa: Record<number, number[] | undefined>,
): S[] {
  const kept = spas.filter((s) => {
    const offered = offeredBySpa[s.id]
    return !offered || treatmentIds.every((id) => offered.includes(id))
  })
  return kept.length ? kept : [...spas]
}

interface SpaSetter {
  location: PanelChoice['location'] | null
  setLocation(l: PanelChoice['location'], offeredIds: number[]): void
}

/**
 * The add-on ids to keep when a spa's add-on list can't be read: every picked
 * add-on (couples: the booker's and the companion's). Single mode has no
 * companion add-on, so its list is the picked add-ons alone.
 */
export function fallbackOfferIds(panel: {
  addons: Array<{ id: number }>
  companionAddon: { id: number } | null
}): number[] {
  const ids = panel.addons.map((a) => a.id)
  if (panel.companionAddon && !ids.includes(panel.companionAddon.id)) ids.push(panel.companionAddon.id)
  return ids
}

/**
 * Choose the spa in step 2. Step 1's add-ons came from `addonSource`'s list
 * before any spa was chosen, and the store's first `setLocation` drops nothing;
 * so a first choice of a different spa first records the source, and the second
 * call drops (with the notice) the add-ons the chosen spa doesn't offer.
 */
export function chooseSpa(
  panel: SpaSetter,
  spa: PanelChoice['location'],
  offeredIds: number[],
  addonSource: PanelChoice['location'],
): void {
  if (!panel.location && addonSource.id !== spa.id) {
    panel.setLocation({ id: addonSource.id, name: addonSource.name }, [])
  }
  panel.setLocation({ id: spa.id, name: spa.name }, offeredIds)
}
