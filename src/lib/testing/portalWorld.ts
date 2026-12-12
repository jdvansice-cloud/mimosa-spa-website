// Stand-ins for what the portal's routes (/api/portal/profile, /history and
// /auth/*) depend on: the Supabase session, the Supabase accounts, the
// database tables, Mindbody and the WhatsApp sender. Test-only: nothing under
// src/ outside *.test.ts imports this.
//
// A test file wires the stand-ins in with one line per module:
//   vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
//   vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
//   vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)
//   vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/portalWorld')).watiModule)

import { vi } from 'vitest'
import { whatsAppNumber } from '@/lib/portal/phones'
import { fakeSupabase, type FakeTables } from './fakeSupabase'

/** A Supabase account, as the auth server answers with it. */
export interface PortalUser {
  id: string
  email: string
  /** Set once the address was proved to Supabase (a code or a link sent to it). */
  email_confirmed_at: string | null
  user_metadata: Record<string, unknown>
  /** What only the server can write about an account (the service role). */
  app_metadata?: Record<string, unknown>
}

/** A client as Mindbody has it. */
export interface WorldClient {
  /** Only to make Mindbody answer with another client than the one asked for; left out, it is the id asked for. */
  Id?: string
  FirstName: string
  LastName: string
  Email: string | null
  MobilePhone: string | null
  HomePhone?: string | null
}

const ANA: WorldClient = { FirstName: 'Ana', LastName: 'Pérez', Email: 'ana@example.com', MobilePhone: '50766124546' }

export const world = {
  /** Who the session cookie belongs to; null when nobody is signed in. */
  user: null as PortalUser | null,
  /**
   * What the session's token says about how it was opened (its `amr` claim):
   * by a code unless a test says otherwise. null: the token does not say.
   */
  sessionOpenedWith: [{ method: 'otp', timestamp: 1764774000 }] as unknown[] | null,
  /** Every Supabase account there is. The session's user is one of them. */
  accounts: [] as PortalUser[],
  /** The password an account answers to, by account id. Supabase never shows it; none for most accounts. */
  passwords: {} as Record<string, string>,
  /** What the auth server answers instead of changing an account; null when it changes it. */
  accountUpdateError: null as string | null,
  /** The one-time sign-in tokens the browser can still turn into a session. */
  liveTokens: [] as string[],
  tables: { profiles: [] } as FakeTables,
  /** The database does not answer when `profiles` is read. */
  profilesUnreadable: false,
  /** Other tables the database does not answer reads of. */
  unreadableTables: [] as string[],
  /** The clients Mindbody has, by id. Client 501 is Ana unless a test changes her. */
  clients: {} as Record<string, WorldClient>,
  /** One-time codes Supabase would exchange for a session (the `code` of a sign-in link), and whose they are. */
  signInCodes: {} as Record<string, PortalUser>,
  /** Mindbody does not answer. */
  mindbodyDown: false,
  /** Every request that reached Mindbody, in order. Each one is metered. */
  mindbody: [] as string[],
  /** Every code WhatsApp delivered, in order. Each message is paid for. */
  whatsapp: [] as Array<{ phone: string; code: string }>,
  /** What WATI answers instead of delivering; null when it delivers. */
  whatsappError: null as string | null,
}

/** Call in beforeEach: nobody signed in, no accounts, no linked clients, no calls made. */
export function resetWorld() {
  world.user = null
  world.sessionOpenedWith = [{ method: 'otp', timestamp: 1764774000 }]
  world.accounts = []
  world.passwords = {}
  world.accountUpdateError = null
  world.liveTokens = []
  world.tables = { profiles: [] }
  world.profilesUnreadable = false
  world.unreadableTables = []
  world.clients = { '501': { ...ANA } }
  world.signInCodes = {}
  world.mindbodyDown = false
  world.mindbody = []
  world.whatsapp = []
  world.whatsappError = null
}

/**
 * A Supabase account, with the `profiles` row the database's trigger makes for
 * every new account (migration 001, `handle_new_user`).
 */
export function account(email: string, over: { id?: string; role?: string; confirmed?: boolean } = {}): PortalUser {
  const user: PortalUser = {
    id: over.id ?? `user-${world.accounts.length + 1}`,
    email,
    email_confirmed_at: over.confirmed === false ? null : '2026-01-01T00:00:00.000Z',
    user_metadata: {},
  }
  world.accounts.push(user)
  world.tables.profiles.push({ id: user.id, email, full_name: '', role: over.role ?? 'user', mindbody_client_id: null })
  return user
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
    email_confirmed_at: '2026-01-01T00:00:00.000Z',
    user_metadata: link.metadataClientId === undefined ? {} : { mindbody_client_id: link.metadataClientId },
  }
  world.accounts.push(world.user)
  if (link.linkedClientId !== undefined) {
    world.tables.profiles.push({ id: 'user-1', email: 'ana@example.com', mindbody_client_id: link.linkedClientId })
  }
}

/** Signs in as an account made with `account()`. */
export function signInAs(user: PortalUser) {
  world.user = user
}

/** The `profiles` row of an account. */
export function profileOf(user: { id: string }) {
  return world.tables.profiles.find((row) => row.id === user.id)
}

const database = () =>
  fakeSupabase(world.tables, {
    readFails: (table) => (table === 'profiles' && world.profilesUnreadable) || world.unreadableTables.includes(table),
    // What the real table fills in (migrations 20260129, 20260401 and 20261203).
    defaults: {
      phone_verifications: () => ({ id: crypto.randomUUID(), used: false, attempts: 0, created_at: new Date().toISOString() }),
    },
  })

/** `@/lib/supabase/server`: the client that reads the session from the request's cookies. */
export const supabaseServerModule = {
  createClient: async () => ({
    auth: {
      getUser: async () =>
        world.user
          ? { data: { user: world.user }, error: null }
          : { data: { user: null }, error: { message: 'Auth session missing!' } },
      // The session as the cookies hold it. Its token is three parts; the
      // middle one is the claims, which is all that is read from it.
      getSession: async () => {
        if (!world.user) return { data: { session: null }, error: null }
        const claims = { sub: world.user.id, ...(world.sessionOpenedWith ? { amr: world.sessionOpenedWith } : {}) }
        const token = `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`
        return { data: { session: { access_token: token } }, error: null }
      },
      exchangeCodeForSession: async (code: string) => {
        const user = world.signInCodes[code]
        if (!user) return { data: { user: null, session: null }, error: { message: 'invalid flow state' } }
        world.user = user
        return { data: { user, session: {} }, error: null }
      },
    },
    from: (table: string) => database().from(table),
  }),
}

const byEmail = (email: string) => world.accounts.find((a) => a.email.toLowerCase() === email.toLowerCase())

/**
 * The service-role client's `auth.admin`, as far as the sign-in routes use it.
 * The token a magic link carries is written `magic:<email>`, so a test can say
 * whose session a route handed out.
 */
const authAdmin = {
  createUser: async (attrs: {
    email: string
    email_confirm?: boolean
    user_metadata?: Record<string, unknown>
    app_metadata?: Record<string, unknown>
  }) => {
    if (byEmail(attrs.email)) {
      return {
        data: { user: null },
        error: { code: 'email_exists', message: 'A user with this email address has already been registered' },
      }
    }
    const user = account(attrs.email, { confirmed: attrs.email_confirm === true })
    user.user_metadata = { ...attrs.user_metadata }
    if (attrs.app_metadata) user.app_metadata = { ...attrs.app_metadata }
    return { data: { user }, error: null }
  },
  generateLink: async (params: { type: string; email: string }) => {
    const user = byEmail(params.email)
    if (params.type !== 'magiclink' || !user) {
      return { data: { user: null, properties: null }, error: { message: 'User not found' } }
    }
    const token = `magic:${user.email}`
    if (!world.liveTokens.includes(token)) world.liveTokens.push(token)
    return { data: { user, properties: { hashed_token: token } }, error: null }
  },
  updateUserById: async (
    id: string,
    attrs: {
      user_metadata?: Record<string, unknown>
      app_metadata?: Record<string, unknown>
      password?: string
      email_confirm?: boolean
    }
  ) => {
    if (world.accountUpdateError) return { data: { user: null }, error: { message: world.accountUpdateError } }
    const user = world.accounts.find((a) => a.id === id)
    if (!user) return { data: { user: null }, error: { message: 'User not found' } }
    user.user_metadata = { ...user.user_metadata, ...attrs.user_metadata }
    if (attrs.app_metadata) user.app_metadata = { ...user.app_metadata, ...attrs.app_metadata }
    if (attrs.password !== undefined) {
      world.passwords[id] = attrs.password
      // As the auth server is taken to do: a new password ends the account's
      // sessions and its one-time tokens.
      world.liveTokens = world.liveTokens.filter((token) => token !== `magic:${user.email}`)
    }
    if (attrs.email_confirm) user.email_confirmed_at ??= new Date().toISOString()
    return { data: { user }, error: null }
  },
}

/** `@supabase/supabase-js`: the service-role client. */
export const supabaseModule = {
  createClient: () => Object.assign(database(), { auth: { admin: authAdmin } }),
}

const history = (kind: string) => async (params: { clientId: string }) => {
  world.mindbody.push(`${kind} ${params.clientId}`)
  return { visits: [{ Id: 1, ClientId: params.clientId }], purchases: [{ Id: 2 }], pagination: null }
}

export const mindbodyModule = {
  // Mindbody answers with the client's id as text.
  getClientWithCustomFields: async (clientId: string) => {
    world.mindbody.push(`client ${clientId}`)
    if (world.mindbodyDown) throw new Error('Mindbody API error: 503')
    const client = world.clients[clientId]
    if (!client) return null
    return {
      Id: clientId,
      HomePhone: null,
      ...client,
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

/** `@/lib/booking/wati`: the WhatsApp sender. */
export const watiModule = {
  // As the real sender: it refuses the numbers the front desk types for "no
  // phone", and delivers to the number written with its country code.
  sendOtpCode: async (phone: string, code: string) => {
    if (world.whatsappError) return { result: false, error: world.whatsappError }
    const real = await vi.importActual<typeof import('@/lib/booking/wati')>('@/lib/booking/wati')
    if (real.isPlaceholderPhone(phone)) return { result: false, error: 'placeholder phone' }
    world.whatsapp.push({ phone: whatsAppNumber(phone), code })
    return { result: true }
  },
}
