export const MAX_HOME_PICKS = 6

/** The error text of a read that failed because 20261209_home_strip.sql has not run. */
export const HOME_STRIP_MIGRATION_MISSING = /home_rank|home_image_url|home_most_booked/

export interface HomePick {
  id: number
  imageUrl: string | null
}

export type HomePicksResult = { ok: true; picks: HomePick[] } | { ok: false; error: string }

/** The picks the admin page sends: at most 6, unique ids, photo null or on our own storage host. */
export function parseHomePicks(body: unknown): HomePicksResult {
  const list = body && typeof body === 'object' ? (body as { picks?: unknown }).picks : undefined
  if (!Array.isArray(list)) return { ok: false, error: 'Falta la lista de tratamientos' }
  if (list.length > MAX_HOME_PICKS) return { ok: false, error: `Máximo ${MAX_HOME_PICKS} tratamientos` }

  let storageHost: string | null = null
  try {
    storageHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').host
  } catch {
    storageHost = null
  }

  const seen = new Set<number>()
  const picks: HomePick[] = []
  for (const raw of list) {
    const item = (raw && typeof raw === 'object' ? raw : {}) as { id?: unknown; imageUrl?: unknown }
    const id = item.id
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return { ok: false, error: 'Tratamiento no válido' }
    if (seen.has(id)) return { ok: false, error: 'Tratamiento repetido' }
    seen.add(id)

    const image = item.imageUrl ?? null
    if (image !== null) {
      let ok = false
      if (typeof image === 'string' && storageHost) {
        try {
          const u = new URL(image)
          ok = u.protocol === 'https:' && u.host === storageHost
        } catch {
          ok = false
        }
      }
      if (!ok) return { ok: false, error: 'Foto no válida' }
    }
    picks.push({ id, imageUrl: image as string | null })
  }
  return { ok: true, picks }
}
