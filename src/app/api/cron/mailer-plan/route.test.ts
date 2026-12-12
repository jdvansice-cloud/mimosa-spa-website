import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeRow, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutTable } from '@/lib/testing/missingColumn'
import { captureLog } from '@/lib/testing/writtenLog'
import { addDays } from '@/lib/bookingPanel/dates'
import { isHoldout } from '@/lib/mailer/audience'
import type { MailerFlow } from '@/lib/mailer/types'

// The daily planner: at 9:20 in Panama it decides who is due which offer email
// (birthday gift, second visit, win-back), checks consent and the sending
// limits, makes each person's offer code and queues the email for the sender.
// The real route, with the database and the email key replaced.

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
const db = vi.hoisted(() => ({
  reads: [] as string[],
  writes: [] as string[],
  /** The options of each email_sends upsert. */
  sendUpserts: [] as Array<Record<string, unknown> | undefined>,
  wrap: (c: unknown) => c,
  createClient: vi.fn(),
}))
const email = vi.hoisted(() => ({ isEmailConfigured: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: db.createClient }))
vi.mock('@/lib/email/resend', () => email)

import { GET } from './route'

const run = (auth = 'Bearer cron-secret') =>
  GET(new NextRequest('https://mimosa.example/api/cron/mailer-plan', { headers: { authorization: auth } }))

// 14:20 UTC = 9:20 on Saturday 12 December 2026 in Panama.
const NOW = '2026-12-12T14:20:00Z'
const TODAY = '2026-12-12'
const SLOT = '2026-12-12T14:00:00.000Z'
const ago = (days: number) => addDays(TODAY, -days)

const OFFER = {
  offerName: 'Facial express',
  shortText: 'Un facial de regalo en tu próxima visita.',
  validDays: 30,
  weekdays: [1, 2, 3, 4],
  serviceId: 418,
}
type Flags = Partial<Record<MailerFlow, boolean>>
const settings = (enabled: Flags, global: FakeRow = {}, offers: Partial<Record<MailerFlow, FakeRow>> = {}) => [
  { key: 'birthday', value: { enabled: enabled.birthday ?? false, offer: { ...OFFER, ...offers.birthday } } },
  { key: 'second_visit', value: { enabled: enabled.second_visit ?? false, offer: { ...OFFER, ...offers.second_visit } } },
  { key: 'winback', value: { enabled: enabled.winback ?? false, offer: { ...OFFER, ...offers.winback } } },
  { key: 'global', value: { paused: false, pausedReason: null, winbackCatchupUntil: null, mailchimpSyncedAt: null, resumedAt: null, ...global } },
]

/** `count` client ids from `from` up whose comparison-group draw for the flow is `holdout`. */
const ids = (flow: MailerFlow, holdout: boolean, count: number, from = 1000): string[] => {
  const out: string[] = []
  for (let n = from; out.length < count; n++) if (isHoldout(String(n), flow) === holdout) out.push(String(n))
  return out
}

const client = (id: string, over: FakeRow = {}) => ({
  id,
  first_name: 'Mariela',
  email: `client${id}@example.com`,
  phone: null,
  promo_email_ok: null,
  birth_md: null,
  ...over,
})
const BIRTH_MD = 1212
const yes = (address: string, at = '2026-12-01T10:00:00Z') => ({ email: address, status: 'yes', source: 'signin', at })
const no = (address: string, at = '2026-12-05T10:00:00Z') => ({ email: address, status: 'no', source: 'unsubscribe', at })

let apptId = 0
const visit = (clientId: string, date: string, status = 'Completed') => ({
  id: ++apptId,
  client_id: clientId,
  start_datetime: `${date}T10:00:00`,
  status,
  location_id: 1,
})

const world = (t: FakeTables) => {
  tables.current = {
    mailer_settings: settings({}),
    mb_clients: [],
    mb_appointments: [],
    email_consents: [],
    email_sends: [],
    email_offers: [],
    ...t,
  }
}

const sends = () => tables.current.email_sends
const offers = () => tables.current.email_offers
const sendOf = (clientId: string) => sends().filter((r) => r.client_id === clientId)

/** The fake overwrites on conflict; the real upsert with ignoreDuplicates leaves the stored row alone. */
function honouringIgnoreDuplicates(client: SupabaseClient): SupabaseClient {
  return {
    ...client,
    from: (name: string) => {
      const real = client.from(name) as unknown as Record<string, (...a: unknown[]) => unknown>
      if (name !== 'email_sends') return real
      return {
        ...real,
        upsert: (rows: FakeRow | FakeRow[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
          db.sendUpserts.push(opts)
          let list = Array.isArray(rows) ? rows : [rows]
          if (opts?.ignoreDuplicates) {
            const keys = (opts.onConflict ?? 'id').split(',').map((k) => k.trim())
            const stored = tables.current.email_sends ?? []
            list = list.filter((r) => !stored.some((s) => keys.every((k) => s[k] === r[k])))
          }
          return real.upsert(list, opts)
        },
      }
    },
  } as unknown as SupabaseClient
}

let log: () => string

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('MAILER_SECRET', 'mailer-secret')
  tables.current = {}
  apptId = 0
  db.reads = []
  db.writes = []
  db.sendUpserts = []
  db.wrap = (c) => c
  db.createClient.mockReset().mockImplementation(() =>
    db.wrap(
      honouringIgnoreDuplicates(
        fakeSupabase(tables.current as FakeTables, {
          readFails: (table) => {
            db.reads.push(table)
            return false
          },
          writeFails: (table, { kind }) => {
            db.writes.push(`${kind}:${table}`)
            return false
          },
        })
      )
    )
  )
  email.isEmailConfigured.mockReset().mockReturnValue(true)
  log = captureLog()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/cron/mailer-plan, before anything is planned', () => {
  it('refuses a call without the cron secret', async () => {
    world({ mailer_settings: settings({ birthday: true }) })
    const res = await run('Bearer wrong')
    expect(res.status).toBe(401)
    expect(db.createClient).not.toHaveBeenCalled()
  })

  it.each([
    ['MAILER_SECRET', () => vi.stubEnv('MAILER_SECRET', '')],
    ['the email key', () => email.isEmailConfigured.mockReturnValue(false)],
  ])('without %s it plans nothing and never opens the database', async (_what, unset) => {
    unset()
    world({ mailer_settings: settings({ birthday: true }), mb_clients: [client('1001', { birth_md: BIRTH_MD })] })
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not configured' })
    expect(db.createClient).not.toHaveBeenCalled()
  })

  it('before the migration (no mailer_settings table) answers 200 "not migrated" and writes nothing', async () => {
    world({ mb_clients: [client('1001', { birth_md: BIRTH_MD })] })
    db.wrap = (c) => withoutTable(c as SupabaseClient, 'mailer_settings')
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not migrated' })
    expect(db.writes).toEqual([])
  })

  it('with the settings table but without email_sends it answers "not migrated" and writes nothing', async () => {
    const [a] = ids('birthday', false, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      email_consents: [yes(`client${a}@example.com`)],
    })
    db.wrap = (c) => withoutTable(c as SupabaseClient, 'email_sends')
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not migrated' })
    expect(offers()).toEqual([])
  })

  it('a settings read that fails for another reason is an error, and nothing is written', async () => {
    world({ mailer_settings: settings({ birthday: true }) })
    db.createClient.mockImplementation(() =>
      fakeSupabase(tables.current as FakeTables, { readFails: (table) => table === 'mailer_settings' })
    )
    const res = await run()
    expect(res.status).toBe(500)
    expect(sends()).toEqual([])
  })

  it('with every flow off it stops after the settings: nothing else is read or written', async () => {
    world({ mailer_settings: settings({}), mb_clients: [client('1001', { birth_md: BIRTH_MD })] })
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'all flows off' })
    expect(db.reads.filter((t) => t !== 'mailer_settings')).toEqual([])
    expect(db.writes).toEqual([])
  })

  it('while the owner has paused the offer emails it plans nothing', async () => {
    world({
      mailer_settings: settings({ birthday: true }, { paused: true, pausedReason: 'rebotes' }),
      mb_clients: [client('1001', { birth_md: BIRTH_MD })],
      email_consents: [yes('client1001@example.com')],
    })
    const res = await run()
    expect(await res.json()).toEqual({ skipped: 'paused' })
    expect(db.reads.filter((t) => t !== 'mailer_settings')).toEqual([])
    expect(db.writes).toEqual([])
  })

  it('a flow switched on with no offer named is not ready: nothing is planned for it, and the answer says so', async () => {
    const [a] = ids('birthday', false, 1)
    world({
      mailer_settings: settings({ birthday: true }, {}, { birthday: { offerName: '  ' } }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      email_consents: [yes(`client${a}@example.com`)],
    })
    const res = await run()
    expect(res.status).toBe(200)
    expect((await res.json()).flows).toMatchObject({ birthday: 'no offer set' })
    expect(sends()).toEqual([])
    expect(offers()).toEqual([])
  })
})

describe('GET /api/cron/mailer-plan, the birthday gift', () => {
  it('queues only the client who said yes: not one with no answer, a placeholder address or a later "no"', async () => {
    const [a, b, c, e] = ids('birthday', false, 4)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [
        client(a, { birth_md: BIRTH_MD, email: ' Ana.Perez@Example.COM ', first_name: 'Ana' }),
        client(b, { birth_md: BIRTH_MD }),
        client(c, { birth_md: BIRTH_MD, email: 'editar.correo@hotmail.com' }),
        client(e, { birth_md: BIRTH_MD }),
        // Not today's birthday.
        client('999', { birth_md: 1213 }),
      ],
      email_consents: [
        yes('ana.perez@example.com'),
        yes('editar.correo@hotmail.com'),
        yes(`client${e}@example.com`, '2026-11-01T10:00:00Z'),
        no(`client${e}@example.com`, '2026-12-01T10:00:00Z'),
        yes('client999@example.com'),
      ],
    })

    const res = await run()

    expect(res.status).toBe(200)
    expect(sends()).toHaveLength(1)
    const [row] = sends()
    expect(row).toMatchObject({
      email: 'ana.perez@example.com',
      client_id: a,
      flow: 'birthday',
      step: 1,
      period: '2026',
      status: 'queued',
      holdout: false,
      scheduled_for: SLOT,
    })
    expect(offers()).toHaveLength(1)
    expect(offers()[0]).toMatchObject({
      code: row.offer_code,
      kind: 'personal',
      flow: 'birthday',
      offer_name: 'Facial express',
      weekdays: [1, 2, 3, 4],
      valid_until: '2027-01-11',
      first_visit_only: false,
      client_id: a,
      active: true,
    })
    expect(String(row.offer_code)).toMatch(/^[A-Z2-9]{6}$/)
    // The offer is written before the email that carries its code.
    expect(db.writes).toEqual(['insert:email_offers', 'upsert:email_sends'])
    expect(db.sendUpserts).toEqual([{ onConflict: 'client_id,flow,step,period', ignoreDuplicates: true }])
    expect((await res.json()).flows.birthday).toMatchObject({ queued: 1, holdout: 0, skipped: 0 })
  })

  it('a filler birth date (the record\'s own year or near it; 2000 on the creation day) gets no gift and no row; real dates do', async () => {
    const [real, sameDayOtherYear, year2000, nearCreation, creationDay] = ids('birthday', false, 5)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [
        client(real, { birth_md: BIRTH_MD, birth_date: '1985-12-12', creation_date: '2023-05-01T10:00:00' }),
        client(sameDayOtherYear, { birth_md: BIRTH_MD, birth_date: '1990-12-12', creation_date: '2018-12-12T09:00:00' }),
        client(year2000, { birth_md: BIRTH_MD, birth_date: '2000-12-12', creation_date: '2019-12-12T09:00:00' }),
        client(nearCreation, { birth_md: BIRTH_MD, birth_date: '2022-12-12', creation_date: '2025-02-03T11:00:00' }),
        client(creationDay, { birth_md: BIRTH_MD, birth_date: '2024-12-12', creation_date: '2024-12-12T15:20:00' }),
      ],
      email_consents: [real, sameDayOtherYear, year2000, nearCreation, creationDay].map((id) => yes(`client${id}@example.com`)),
    })

    const res = await run()

    expect(sends().map((r) => r.client_id).sort()).toEqual([real, sameDayOtherYear].sort())
    for (const id of [year2000, nearCreation, creationDay]) expect(sendOf(id)).toEqual([])
    expect(offers().map((o) => o.client_id).sort()).toEqual([real, sameDayOtherYear].sort())
    expect((await res.json()).flows.birthday).toMatchObject({ queued: 2, holdout: 0, skipped: 0 })
  })

  it('Mindbody\'s promotional-email box left unticked (its default here) does not stop a client who said yes', async () => {
    const [a] = ids('birthday', false, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD, promo_email_ok: false })],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sendOf(a)).toEqual([expect.objectContaining({ flow: 'birthday', status: 'queued' })])
    expect(offers()).toEqual([expect.objectContaining({ client_id: a, code: sendOf(a)[0].offer_code })])
  })

  it('a client in the comparison group gets a holdout row and no offer', async () => {
    const [h] = ids('birthday', true, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(h, { birth_md: BIRTH_MD })],
      email_consents: [yes(`client${h}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([
      expect.objectContaining({ client_id: h, flow: 'birthday', status: 'holdout', holdout: true, offer_code: null }),
    ])
    expect(offers()).toEqual([])
  })

  it('a second run the same day adds no row and no offer', async () => {
    const [a] = ids('birthday', false, 1)
    const [h] = ids('birthday', true, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD }), client(h, { birth_md: BIRTH_MD })],
      email_consents: [yes(`client${a}@example.com`), yes(`client${h}@example.com`)],
    })
    await run()
    const first = sends().map((r) => ({ ...r }))
    expect(first).toHaveLength(2)
    expect(offers()).toHaveLength(1)

    const res = await run()

    expect(res.status).toBe(200)
    expect(sends()).toEqual(first)
    expect(offers()).toHaveLength(1)
  })

  it('a key already planned is not planned again, even when the limits would let it through (no second offer)', async () => {
    const [a] = ids('birthday', false, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    // The sender could not send it this morning: a failed row does not count for the limits.
    Object.assign(sends()[0], { status: 'failed', skip_reason: 'HTTP 422' })

    await run()

    expect(sends()).toHaveLength(1)
    expect(offers()).toHaveLength(1)
  })

  it('one address on two client records gets one birthday email', async () => {
    const [a, b] = ids('birthday', false, 2)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD, email: 'shared@example.com' }), client(b, { birth_md: BIRTH_MD, email: 'Shared@Example.com' })],
      email_consents: [yes('shared@example.com')],
    })
    await run()
    expect(sends().filter((r) => r.status === 'queued')).toHaveLength(1)
    expect(sends()).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'skipped', skip_reason: 'duplicate_email' })])
    )
    expect(offers()).toHaveLength(1)
  })

  it('a code already taken is drawn again, and every email keeps its own offer', async () => {
    const [a] = ids('birthday', false, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      email_consents: [yes(`client${a}@example.com`)],
    })
    let clashes = 1
    db.wrap = (c) => {
      const base = c as SupabaseClient
      return {
        ...base,
        from: (name: string) => {
          const real = base.from(name) as unknown as Record<string, (...a: unknown[]) => unknown>
          if (name !== 'email_offers' || clashes === 0) return real
          return {
            ...real,
            insert: () => {
              clashes--
              const answer = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "email_offers_pkey"' } }
              return { select: () => Promise.resolve(answer), then: (r: (v: unknown) => unknown) => Promise.resolve(answer).then(r) }
            },
          }
        },
      }
    }
    const res = await run()
    expect(res.status).toBe(200)
    expect(offers()).toHaveLength(1)
    expect(sendOf(a)).toEqual([expect.objectContaining({ status: 'queued', offer_code: offers()[0].code })])
  })
})

describe('GET /api/cron/mailer-plan, the second visit', () => {
  it.each([
    [22, 1],
    [29, 2],
  ])('a client whose one visit was %i days ago is queued for step %i', async (days, step) => {
    const [a] = ids('second_visit', false, 1)
    world({
      mailer_settings: settings({ second_visit: true }),
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(days))],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([
      expect.objectContaining({ client_id: a, flow: 'second_visit', step, period: '0', status: 'queued' }),
    ])
    expect(offers()).toEqual([expect.objectContaining({ flow: 'second_visit', client_id: a })])
  })

  it('a client with two completed visits is not planned, even when the last one was 22 days ago', async () => {
    const [a] = ids('second_visit', false, 1)
    world({
      mailer_settings: settings({ second_visit: true }),
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(200), 'Arrived'), visit(a, ago(22))],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([])
    expect(offers()).toEqual([])
  })

  it('a client with an appointment already booked is not planned', async () => {
    const [a] = ids('second_visit', false, 1)
    world({
      mailer_settings: settings({ second_visit: true }),
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(22)), visit(a, addDays(TODAY, 3), 'Booked')],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([])
  })

  it('reads every appointment, past the first thousand', async () => {
    const [a] = ids('second_visit', false, 1)
    const others = Array.from({ length: 1500 }, (_, i) => visit(String(50_000 + i), ago(200)))
    world({
      mailer_settings: settings({ second_visit: true }),
      mb_clients: [client(a)],
      // In id order the client's first visit is the first row and the second
      // visit the last, after the first thousand: it must still count.
      mb_appointments: [{ ...visit(a, ago(22)), id: 0 }, ...others, { ...visit(a, ago(3)), id: 99_999 }],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([])
  })
})

describe('GET /api/cron/mailer-plan, the win-back', () => {
  it('a client whose last visit was 61 days ago is queued at the 60-day mark, for that visit', async () => {
    const [a] = ids('winback', false, 1)
    world({
      mailer_settings: settings({ winback: true }),
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(300)), visit(a, ago(61))],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([
      expect.objectContaining({ client_id: a, flow: 'winback', step: 60, period: ago(61), status: 'queued' }),
    ])
  })

  it('without the catch-up, a client 100 days away (between marks) is not planned; nor one with a booking ahead', async () => {
    const [a, b] = ids('winback', false, 2)
    world({
      mailer_settings: settings({ winback: true }, { winbackCatchupUntil: ago(1) }),
      mb_clients: [client(a), client(b)],
      mb_appointments: [visit(a, ago(100)), visit(b, ago(61)), visit(b, addDays(TODAY, 4), 'Confirmed')],
      email_consents: [yes(`client${a}@example.com`), yes(`client${b}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([])
  })

  it('a client booked for later today is not planned', async () => {
    const [a] = ids('winback', false, 1)
    world({
      mailer_settings: settings({ winback: true }),
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(61)), { ...visit(a, TODAY, 'Booked'), start_datetime: `${TODAY}T16:00:00` }],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sends()).toEqual([])
  })

  it('with the catch-up on and 200 clients due, 150 are queued today and the rest wait for a later day', async () => {
    const due = ids('winback', false, 200)
    world({
      mailer_settings: settings({ winback: true }, { winbackCatchupUntil: addDays(TODAY, 13) }),
      mb_clients: due.map((id) => client(id)),
      mb_appointments: due.map((id) => visit(id, ago(100))),
      email_consents: due.map((id) => yes(`client${id}@example.com`)),
    })

    const res = await run()

    expect(sends().filter((r) => r.status === 'queued')).toHaveLength(150)
    expect(sends()).toHaveLength(150)
    expect(sends().every((r) => r.step === 60 && r.period === ago(100))).toBe(true)
    expect(offers()).toHaveLength(150)
    expect((await res.json()).flows.winback).toMatchObject({ queued: 150, waiting: 50 })

    // A second run the same day plans no more: today's 150 are used up.
    await run()
    expect(sends()).toHaveLength(150)
    expect(offers()).toHaveLength(150)
  })

  it('on the catch-up\'s last day it still runs; the day after, it is over', async () => {
    const [a] = ids('winback', false, 1)
    const base = {
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(100))],
      email_consents: [yes(`client${a}@example.com`)],
    }
    world({ ...base, mailer_settings: settings({ winback: true }, { winbackCatchupUntil: TODAY }) })
    await run()
    expect(sends()).toHaveLength(1)

    world({ ...base, mailer_settings: settings({ winback: true }, { winbackCatchupUntil: ago(1) }) })
    await run()
    expect(sends()).toEqual([])
  })
})

describe('GET /api/cron/mailer-plan, the sending limits', () => {
  const recentRow = (address: string, over: FakeRow) => ({
    id: `old-${address}`,
    email: address,
    client_id: '1',
    flow: 'winback',
    step: 60,
    period: '2026-09-01',
    offer_code: 'OLDONE',
    holdout: false,
    status: 'sent',
    skip_reason: null,
    scheduled_for: '2026-12-11T14:00:00.000Z',
    sent_at: '2026-12-11T14:30:00.000Z',
    ...over,
  })

  /** A client whose last visit was 61 days ago: due the 60-day win-back today. */
  const winbackWorld = (sendsBefore: FakeRow[]) => {
    const [a] = ids('winback', false, 1)
    const address = `client${a}@example.com`
    world({
      mailer_settings: settings({ winback: true }),
      mb_clients: [client(a)],
      mb_appointments: [visit(a, ago(61))],
      email_consents: [yes(address)],
      email_sends: sendsBefore.map((r) => ({ ...r, email: address })),
    })
    return a
  }

  it.each([
    ['sent yesterday', { status: 'sent' }],
    ['claimed by the sender yesterday (possibly sent)', { status: 'failed', skip_reason: 'sending', sent_at: null }],
    ['queued earlier today', { status: 'queued', scheduled_for: SLOT, sent_at: null }],
  ])('an email %s counts: the win-back is skipped for the 3-day limit', async (_what, over) => {
    const a = winbackWorld([recentRow('', over)])
    await run()
    expect(sendOf(a)).toEqual([expect.objectContaining({ status: 'skipped', skip_reason: 'limit_3d', offer_code: null })])
    expect(offers()).toEqual([])
  })

  it.each([
    ['failed for another reason', { status: 'failed', skip_reason: 'HTTP 422', sent_at: null }],
    ['skipped by the sender', { status: 'skipped', skip_reason: 'no_consent', sent_at: null }],
  ])('an email %s does not count', async (_what, over) => {
    const a = winbackWorld([recentRow('', over)])
    await run()
    expect(sendOf(a)).toEqual([expect.objectContaining({ status: 'queued' })])
  })

  /** Four emails sent to the address in the last 30 days, the newest 5 days ago. */
  const fourThisMonth = (address: string) =>
    [5, 10, 15, 20].map((d) =>
      recentRow(address, {
        id: `old-${d}`,
        period: ago(200 + d),
        scheduled_for: `${ago(d)}T14:00:00.000Z`,
        sent_at: `${ago(d)}T14:30:00.000Z`,
      })
    )

  it('four emails in the last 30 days skip the win-back for the 30-day limit', async () => {
    const a = winbackWorld(fourThisMonth(''))
    await run()
    expect(sendOf(a)).toEqual([expect.objectContaining({ status: 'skipped', skip_reason: 'limit_30d' })])
  })

  it.each([
    ['a win-back sent yesterday (the 3-day limit)', (address: string) => [recentRow(address, {})]],
    ['four emails in the last 30 days (the 30-day limit)', fourThisMonth],
  ])('a birthday is never dropped by the limits: after %s it is queued with its offer', async (_what, before) => {
    const [a] = ids('birthday', false, 1)
    const address = `client${a}@example.com`
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      email_consents: [yes(address)],
      email_sends: before(address),
    })
    await run()
    expect(sendOf(a)).toEqual([expect.objectContaining({ flow: 'birthday', status: 'queued' })])
    expect(offers()).toEqual([expect.objectContaining({ flow: 'birthday', client_id: a, code: sendOf(a)[0].offer_code })])
  })

  it('a birthday past the limits still holds its address: the same client\'s win-back that day is same_day', async () => {
    const a = ids('birthday', false, 40).find((id) => !isHoldout(id, 'winback'))!
    const address = `client${a}@example.com`
    world({
      mailer_settings: settings({ birthday: true, winback: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      mb_appointments: [visit(a, ago(61))],
      email_consents: [yes(address)],
      email_sends: [recentRow(address, {})],
    })
    await run()
    expect(sendOf(a)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ flow: 'birthday', status: 'queued' }),
        expect.objectContaining({ flow: 'winback', status: 'skipped', skip_reason: 'same_day' }),
      ])
    )
    expect(sendOf(a)).toHaveLength(2)
    expect(offers()).toHaveLength(1)
  })

  it('two client records on one address with birthdays today, after a send yesterday: one queued, one duplicate_email', async () => {
    const [a, b] = ids('birthday', false, 2)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD, email: 'shared@example.com' }), client(b, { birth_md: BIRTH_MD, email: 'Shared@Example.com' })],
      email_consents: [yes('shared@example.com')],
      email_sends: [recentRow('shared@example.com', {})],
    })
    await run()
    const birthdays = sends().filter((r) => r.flow === 'birthday')
    expect(birthdays.filter((r) => r.status === 'queued')).toHaveLength(1)
    expect(birthdays.filter((r) => r.status === 'skipped')).toEqual([expect.objectContaining({ skip_reason: 'duplicate_email' })])
    expect(offers()).toHaveLength(1)
  })

  it('a birthday and a win-back for one address on the same day: the birthday goes, the win-back is skipped', async () => {
    const a = ids('birthday', false, 40).find((id) => !isHoldout(id, 'winback'))!
    world({
      mailer_settings: settings({ birthday: true, winback: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD })],
      mb_appointments: [visit(a, ago(61))],
      email_consents: [yes(`client${a}@example.com`)],
    })
    await run()
    expect(sendOf(a)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ flow: 'birthday', status: 'queued' }),
        expect.objectContaining({ flow: 'winback', status: 'skipped', skip_reason: 'same_day' }),
      ])
    )
    expect(offers()).toHaveLength(1)
  })
})

describe('GET /api/cron/mailer-plan, the log', () => {
  it('names no address or name', async () => {
    const [a] = ids('birthday', false, 1)
    const [h] = ids('birthday', true, 1)
    world({
      mailer_settings: settings({ birthday: true }),
      mb_clients: [client(a, { birth_md: BIRTH_MD, first_name: 'Ana' }), client(h, { birth_md: BIRTH_MD, first_name: 'Ana' })],
      email_consents: [yes(`client${a}@example.com`), yes(`client${h}@example.com`)],
    })
    await run()
    expect(log()).not.toMatch(/@|Ana/)
  })
})
