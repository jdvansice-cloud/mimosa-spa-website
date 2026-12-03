import type { PortalClient } from './store'

/** Everything the portal knows that could say which Mindbody client is signed in. */
export interface PortalClientSources {
  /** The signed-in Supabase user. */
  userId: string
  /** `clientId` from the URL, as the magic-link callback leaves it. */
  urlClientId: string | null
  /** The id the browser kept from an earlier visit. */
  storedClientId: number | null
  /** `mindbody_client_id` from the user's metadata. */
  metadataClientId?: unknown
}

export interface PortalClientLoader {
  /** Finds the client id and hands the client's profile to `onLoaded`. Never rejects. */
  load(sources: PortalClientSources): Promise<void>
}

interface PortalClientLoaderOptions {
  onLoaded: (client: PortalClient, clientId: number) => void
  fetchImpl?: typeof fetch
}

function toClientId(value: unknown): number | null {
  const id = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10)
  return Number.isInteger(id) && id > 0 ? id : null
}

/**
 * The id to load, in order: the URL, the one linked to the user in Supabase
 * (`/api/portal/client-id`, the authoritative source), the stored one, the
 * user metadata.
 */
async function findClientId(sources: PortalClientSources, fetchImpl: typeof fetch): Promise<number | null> {
  const fromUrl = toClientId(sources.urlClientId)
  if (fromUrl) return fromUrl

  try {
    const response = await fetchImpl('/api/portal/client-id')
    if (response.ok) {
      const linked = toClientId((await response.json()).clientId)
      if (linked) return linked
    }
  } catch (err) {
    console.error('Error fetching client ID from profile:', err)
  }

  return toClientId(sources.storedClientId) ?? toClientId(sources.metadataClientId)
}

/**
 * Loads the signed-in client's profile once for each user and URL client id.
 *
 * One loader lives as long as the page that made it. It remembers what it
 * already asked for, so calling `load` again for the same user and URL id
 * (an effect that runs again, a repeated auth event) makes no request. The
 * profile request is a Mindbody API call, which is metered.
 */
export function createPortalClientLoader({ onLoaded, fetchImpl }: PortalClientLoaderOptions): PortalClientLoader {
  const request: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init))
  let loadedFor: string | null = null
  let loading: Promise<void> = Promise.resolve()

  const loadOnce = async (sources: PortalClientSources, key: string) => {
    try {
      const clientId = await findClientId(sources, request)
      if (!clientId) return
      const response = await request(`/api/portal/profile?clientId=${clientId}`)
      if (!response.ok) return
      const data = await response.json()
      // Another user or URL id was asked for meanwhile: this answer is stale.
      if (loadedFor !== key) return
      onLoaded(data.client, clientId)
    } catch (err) {
      console.error('Error loading portal client:', err)
    }
  }

  return {
    load(sources) {
      const key = `${sources.userId}|${sources.urlClientId ?? ''}`
      if (key !== loadedFor) {
        loadedFor = key
        loading = loadOnce(sources, key)
      }
      return loading
    },
  }
}
