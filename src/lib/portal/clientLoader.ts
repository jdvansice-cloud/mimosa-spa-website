import type { PortalClient } from './store'

/** Everything the portal knows that could say which Mindbody client is signed in. */
export interface PortalClientSources {
  /** The signed-in Supabase user. */
  userId: string
  /** `mindbody_client_id` from the user's metadata. */
  metadataClientId?: unknown
  /** The id the browser kept from an earlier visit, maybe somebody else's. */
  storedClientId: number | null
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
 * The id to load: the one linked to the user in Supabase
 * (`/api/portal/client-id`, the authoritative source).
 *
 * The profile route answers only for that client and refuses any other id
 * with 403 (`authorizeOwnClient`). That is why no id is taken from the page
 * URL: it could only repeat the linked id or be refused. The user metadata
 * and the stored id are guesses for when the linked id could not be asked
 * for; the one tied to the user goes first, since the stored one may be
 * somebody else's. A wrong guess loads nothing.
 */
async function findClientId(sources: PortalClientSources, fetchImpl: typeof fetch): Promise<number | null> {
  try {
    const response = await fetchImpl('/api/portal/client-id')
    if (response.ok) {
      const linked = toClientId((await response.json()).clientId)
      if (linked) return linked
    }
  } catch (err) {
    console.error('Error fetching client ID from profile:', err)
  }

  return toClientId(sources.metadataClientId) ?? toClientId(sources.storedClientId)
}

/**
 * Loads the signed-in client's profile once for each user.
 *
 * One loader lives as long as the page that made it. It remembers who it
 * already asked for, so calling `load` again for the same user (an effect
 * that runs again, a repeated auth event) makes no request. The profile
 * request is a Mindbody API call, which is metered.
 */
export function createPortalClientLoader({ onLoaded, fetchImpl }: PortalClientLoaderOptions): PortalClientLoader {
  const request: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init))
  let loadedFor: string | null = null
  let loading: Promise<void> = Promise.resolve()

  const loadOnce = async (sources: PortalClientSources) => {
    try {
      const clientId = await findClientId(sources, request)
      if (!clientId) return
      const response = await request(`/api/portal/profile?clientId=${clientId}`)
      if (!response.ok) return
      const data = await response.json()
      // Another user was asked for meanwhile: this answer is stale.
      if (loadedFor !== sources.userId) return
      onLoaded(data.client, clientId)
    } catch (err) {
      console.error('Error loading portal client:', err)
    }
  }

  return {
    load(sources) {
      if (sources.userId !== loadedFor) {
        loadedFor = sources.userId
        loading = loadOnce(sources)
      }
      return loading
    },
  }
}
