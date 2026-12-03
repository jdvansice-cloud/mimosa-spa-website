import { describe, it, expect, vi, afterEach } from 'vitest'
import { createPortalClientLoader, type PortalClientSources } from './clientLoader'
import type { PortalClient } from './store'

const clientOf = (id: number): PortalClient => ({
  Id: id,
  FirstName: `Clienta ${id}`,
  LastName: 'Prueba',
  Email: null,
  MobilePhone: null,
})

interface FakeApiOptions {
  /** What /api/portal/client-id answers: the linked id, 'none' (404) or 'down' (the request throws). */
  linked?: number | 'none' | 'down'
  /** HTTP status of every profile answer. */
  profileStatus?: number
  /** Lets a test hold a profile answer back until it says so. */
  beforeProfileAnswer?: (clientId: number) => Promise<void> | void
}

/** Stands in for the two portal routes and remembers every request made. */
function fakeApi({ linked = 'none', profileStatus = 200, beforeProfileAnswer }: FakeApiOptions = {}) {
  const requests: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input)
    requests.push(url)
    if (url === '/api/portal/client-id') {
      if (linked === 'down') throw new Error('network down')
      if (linked === 'none') return Response.json({ error: 'sin vínculo' }, { status: 404 })
      return Response.json({ clientId: linked, userId: 'user-1' })
    }
    const clientId = Number(new URL(url, 'http://portal.test').searchParams.get('clientId'))
    await beforeProfileAnswer?.(clientId)
    if (profileStatus !== 200) return Response.json({ error: 'falló' }, { status: profileStatus })
    return Response.json({ client: clientOf(clientId) })
  }) as typeof fetch
  return {
    fetchImpl,
    requests,
    profileRequests: () => requests.filter(url => url.startsWith('/api/portal/profile')),
    linkedIdRequests: () => requests.filter(url => url === '/api/portal/client-id'),
  }
}

/** A loader wired to a fake API, plus the list of clients it handed to the store. */
function setup(options?: FakeApiOptions) {
  const api = fakeApi(options)
  const stored: Array<{ client: PortalClient; clientId: number }> = []
  const loader = createPortalClientLoader({
    fetchImpl: api.fetchImpl,
    onLoaded: (client, clientId) => stored.push({ client, clientId }),
  })
  return { ...api, stored, loader }
}

const sources = (over: Partial<PortalClientSources> = {}): PortalClientSources => ({
  userId: 'user-1',
  storedClientId: null,
  metadataClientId: undefined,
  ...over,
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('portal client loader: which client id', () => {
  // The dashboard used to hand over `clientId` from the page URL, and it won
  // over the linked id. The profile route answers only for the client linked
  // to the signed-in user, so a URL can name nothing the linked id does not.
  it('takes no id from the page URL', async () => {
    const { loader, requests, stored } = setup({ linked: 501 })
    await loader.load({ ...sources(), urlClientId: '77' } as PortalClientSources)
    expect(requests).toEqual(['/api/portal/client-id', '/api/portal/profile?clientId=501'])
    expect(stored).toEqual([{ client: clientOf(501), clientId: 501 }])
  })

  it('asks for the linked id, and puts it ahead of the user metadata and the stored one', async () => {
    const { loader, requests, stored } = setup({ linked: 501 })
    await loader.load(sources({ storedClientId: 12, metadataClientId: 34 }))
    expect(requests).toEqual(['/api/portal/client-id', '/api/portal/profile?clientId=501'])
    expect(stored).toEqual([{ client: clientOf(501), clientId: 501 }])
  })

  // With no linked id the profile route goes by the user metadata. The stored
  // id is whoever last used this browser, who may be somebody else.
  it('falls back to the user metadata, ahead of the stored id, when no id is linked', async () => {
    const { loader, stored } = setup({ linked: 'none' })
    await loader.load(sources({ storedClientId: 12, metadataClientId: 34 }))
    expect(stored.map(s => s.clientId)).toEqual([34])
  })

  it('falls back to the stored id when the linked-id request fails, and says so', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { loader, stored } = setup({ linked: 'down' })
    await loader.load(sources({ storedClientId: 12 }))
    expect(stored.map(s => s.clientId)).toEqual([12])
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it('reads the user metadata as a number', async () => {
    const { loader, stored } = setup({ linked: 'none' })
    await loader.load(sources({ metadataClientId: '34' }))
    expect(stored).toEqual([{ client: clientOf(34), clientId: 34 }])
  })

  it('uses the stored id last', async () => {
    const { loader, stored } = setup({ linked: 'none' })
    await loader.load(sources({ storedClientId: 12 }))
    expect(stored.map(s => s.clientId)).toEqual([12])
  })

  it('asks for no profile when there is no id anywhere', async () => {
    const { loader, profileRequests, stored } = setup({ linked: 'none' })
    await loader.load(sources())
    expect(profileRequests()).toEqual([])
    expect(stored).toEqual([])
  })
})

describe('portal client loader: once per page load', () => {
  // The dashboard effect listed `client` among its dependencies, so storing the
  // loaded client ran the effect, and the load, again: about 100 profile
  // requests a minute per open tab, each one a Mindbody API call.
  it('asks for the linked id and the profile once when the effect runs again for the same user', async () => {
    const { loader, linkedIdRequests, profileRequests, stored } = setup({ linked: 501 })

    await loader.load(sources())
    // The store now holds the client and its id; the effect runs again, twice.
    await loader.load(sources({ storedClientId: 501 }))
    await loader.load(sources({ storedClientId: 501 }))

    expect(profileRequests()).toEqual(['/api/portal/profile?clientId=501'])
    expect(linkedIdRequests()).toHaveLength(1)
    expect(stored).toHaveLength(1)
  })

  it('asks once when two loads for the same user overlap', async () => {
    const { loader, profileRequests, stored } = setup({ linked: 501 })
    await Promise.all([loader.load(sources()), loader.load(sources())])
    expect(profileRequests()).toHaveLength(1)
    expect(stored).toHaveLength(1)
  })

  it('loads again when another user signs in', async () => {
    const { loader, profileRequests } = setup({ linked: 501 })
    await loader.load(sources({ userId: 'user-1' }))
    await loader.load(sources({ userId: 'user-2' }))
    expect(profileRequests()).toHaveLength(2)
  })

  it('does not repeat a profile request that failed', async () => {
    const { loader, profileRequests, stored } = setup({ linked: 501, profileStatus: 500 })
    await loader.load(sources())
    await loader.load(sources())
    expect(profileRequests()).toHaveLength(1)
    expect(stored).toEqual([])
  })

  it('hands over nothing when the profile route refuses the id', async () => {
    const { loader, profileRequests, stored } = setup({ linked: 'none', profileStatus: 403 })
    await loader.load(sources({ storedClientId: 12 }))
    expect(profileRequests()).toEqual(['/api/portal/profile?clientId=12'])
    expect(stored).toEqual([])
  })

  it('does not hand over an answer that arrives after another user\'s load began', async () => {
    let releaseFirst = () => {}
    const firstHeld = new Promise<void>(resolve => { releaseFirst = resolve })
    const { loader, stored } = setup({
      beforeProfileAnswer: clientId => (clientId === 77 ? firstHeld : undefined),
    })

    const first = loader.load(sources({ userId: 'user-1', metadataClientId: 77 }))
    const second = loader.load(sources({ userId: 'user-2', metadataClientId: 78 }))
    await second
    releaseFirst()
    await first

    expect(stored.map(s => s.clientId)).toEqual([78])
  })
})
