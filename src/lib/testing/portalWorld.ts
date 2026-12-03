// Stand-ins for what the portal's client routes (/api/portal/profile and
// /api/portal/history) depend on: the Supabase session, the `profiles` table
// and Mindbody. Test-only: nothing under src/ outside *.test.ts imports this.
//
// A test file wires the stand-ins in with one line per module:
//   vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
//   vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
//   vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)

import { fakeSupabase, type FakeTables } from './fakeSupabase'

interface PortalUser {
  id: string
  email: string
  user_metadata: Record<string, unknown>
}

export const world = {
  /** Who the session cookie belongs to; null when nobody is signed in. */
  user: null as PortalUser | null,
  tables: { profiles: [] } as FakeTables,
  /** The database does not answer when `profiles` is read. */
  profilesUnreadable: false,
  /** Every request that reached Mindbody, in order. Each one is metered. */
  mindbody: [] as string[],
}

/** Call in beforeEach: nobody signed in, no linked clients, no Mindbody calls. */
export function resetWorld() {
  world.user = null
  world.tables = { profiles: [] }
  world.profilesUnreadable = false
  world.mindbody = []
}

/**
 * Signs a user in. `linkedClientId` is the Mindbody client in their `profiles`
 * row (no row at all when left out); `metadataClientId` is the one in their
 * user metadata.
 */
export function signIn(link: { linkedClientId?: number | null; metadataClientId?: unknown } = {}) {
  world.user = {
    id: 'user-1',
    email: 'ana@example.com',
    user_metadata: link.metadataClientId === undefined ? {} : { mindbody_client_id: link.metadataClientId },
  }
  if (link.linkedClientId !== undefined) {
    world.tables.profiles.push({ id: 'user-1', email: 'ana@example.com', mindbody_client_id: link.linkedClientId })
  }
}

const database = () => fakeSupabase(world.tables, { readFails: () => world.profilesUnreadable })

/** `@/lib/supabase/server`: the client that reads the session from the request's cookies. */
export const supabaseServerModule = {
  createClient: async () => ({
    auth: {
      getUser: async () =>
        world.user
          ? { data: { user: world.user }, error: null }
          : { data: { user: null }, error: { message: 'Auth session missing!' } },
    },
    from: (table: string) => database().from(table),
  }),
}

/** `@supabase/supabase-js`: the service-role client. */
export const supabaseModule = {
  createClient: () => database(),
}

const history = (kind: string) => async (params: { clientId: string }) => {
  world.mindbody.push(`${kind} ${params.clientId}`)
  return { visits: [{ Id: 1, ClientId: params.clientId }], purchases: [{ Id: 2 }], pagination: null }
}

export const mindbodyModule = {
  getClientWithCustomFields: async (clientId: string) => {
    world.mindbody.push(`client ${clientId}`)
    return {
      Id: clientId,
      FirstName: 'Ana',
      LastName: 'Pérez',
      Email: 'ana@example.com',
      MobilePhone: '50766124546',
      CustomClientFields: [{ Id: 1, DataType: 'Text', Name: 'RUC', Value: '8-123-456' }],
    }
  },
  getCustomClientFields: async () => {
    world.mindbody.push('custom-fields')
    return [{ Id: 1, DataType: 'Text', Name: 'RUC' }]
  },
  // Mindbody answers with the client's id as text.
  updateClient: async (client: { Id: string | number }) => {
    world.mindbody.push(`update ${client.Id}`)
    return { ...client, Id: String(client.Id) }
  },
  searchClients: async (text: string) => {
    world.mindbody.push(`search ${text}`)
    return []
  },
  getClientVisits: history('visits'),
  getClientPurchases: history('purchases'),
  getClientSchedule: history('upcoming'),
}
