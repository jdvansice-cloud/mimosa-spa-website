import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { readMailerSettings, writeFlowSettings, writeGlobal } from './settings'

// The mailer's settings: one row per flow and one global row in
// mailer_settings. A missing row reads as the migration's seed: every flow
// off, nothing paused.

describe('readMailerSettings', () => {
  it('an empty table reads as every flow off and nothing paused', async () => {
    const s = await readMailerSettings(fakeSupabase({ mailer_settings: [] }))
    for (const flow of ['birthday', 'second_visit', 'winback'] as const) {
      expect(s.flows[flow]).toEqual({
        flow,
        enabled: false,
        offer: { offerName: '', shortText: '', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: null },
      })
    }
    expect(s.global).toEqual({ paused: false, pausedReason: null, winbackCatchupUntil: null, mailchimpSyncedAt: null, resumedAt: null })
  })

  it('reads the stored rows, filling any missing field from the seed', async () => {
    const s = await readMailerSettings(
      fakeSupabase({
        mailer_settings: [
          { key: 'birthday', value: { enabled: true, offer: { offerName: 'Facial express', shortText: 'Un regalo', serviceId: 77 } } },
          { key: 'global', value: { paused: true, pausedReason: 'quejas' } },
        ],
      })
    )
    expect(s.flows.birthday).toEqual({
      flow: 'birthday',
      enabled: true,
      offer: { offerName: 'Facial express', shortText: 'Un regalo', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: 77 },
    })
    expect(s.flows.winback.enabled).toBe(false)
    expect(s.global).toEqual({ paused: true, pausedReason: 'quejas', winbackCatchupUntil: null, mailchimpSyncedAt: null, resumedAt: null })
  })

  it('the seed global row, written before resumedAt existed, reads resumedAt as null; a stored one is kept', async () => {
    const seed = { key: 'global', value: { paused: false, pausedReason: null, winbackCatchupUntil: null, mailchimpSyncedAt: null } }
    expect((await readMailerSettings(fakeSupabase({ mailer_settings: [seed] }))).global.resumedAt).toBeNull()
    const resumed = { key: 'global', value: { ...seed.value, resumedAt: '2026-12-12T15:00:00.000Z' } }
    expect((await readMailerSettings(fakeSupabase({ mailer_settings: [resumed] }))).global.resumedAt).toBe('2026-12-12T15:00:00.000Z')
  })

  it('throws when the database does not answer, rather than reading every flow as off', async () => {
    await expect(readMailerSettings(fakeSupabase({ mailer_settings: [] }, { readFails: () => true }))).rejects.toThrow()
  })
})

describe('writeFlowSettings', () => {
  it('stores the flow under its own key and reads back the same', async () => {
    const tables: FakeTables = { mailer_settings: [] }
    const db = fakeSupabase(tables)
    const birthday = {
      flow: 'birthday' as const,
      enabled: true,
      offer: { offerName: 'Facial express', shortText: 'Un regalo', validDays: 20, weekdays: [1, 2], serviceId: 5 },
    }
    await writeFlowSettings(db, birthday)
    await writeFlowSettings(db, { ...birthday, enabled: false })
    expect(tables.mailer_settings).toHaveLength(1)
    expect((await readMailerSettings(db)).flows.birthday).toEqual({ ...birthday, enabled: false })
  })

  it('throws when the database refuses', async () => {
    const db = fakeSupabase({ mailer_settings: [] }, { writeFails: () => true })
    await expect(
      writeFlowSettings(db, {
        flow: 'winback',
        enabled: true,
        offer: { offerName: 'x', shortText: 'y', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: null },
      })
    ).rejects.toThrow()
  })
})

describe('writeGlobal', () => {
  it('a pause keeps the win-back catch-up date and the Mailchimp time', async () => {
    const tables: FakeTables = {
      mailer_settings: [
        {
          key: 'global',
          value: { paused: false, pausedReason: null, winbackCatchupUntil: '2026-12-26', mailchimpSyncedAt: '2026-12-12T05:00:00Z' },
        },
      ],
    }
    const db = fakeSupabase(tables)
    await writeGlobal(db, { paused: true })
    expect((await readMailerSettings(db)).global).toEqual({
      paused: true,
      pausedReason: null,
      winbackCatchupUntil: '2026-12-26',
      mailchimpSyncedAt: '2026-12-12T05:00:00Z',
      resumedAt: null,
    })
  })

  it('writes the whole global row when there was none', async () => {
    const tables: FakeTables = { mailer_settings: [] }
    await writeGlobal(fakeSupabase(tables), { paused: true, pausedReason: 'rebotes' })
    expect(tables.mailer_settings).toEqual([
      expect.objectContaining({
        key: 'global',
        value: { paused: true, pausedReason: 'rebotes', winbackCatchupUntil: null, mailchimpSyncedAt: null, resumedAt: null },
      }),
    ])
  })

  it('throws when the database refuses', async () => {
    const db = fakeSupabase({ mailer_settings: [] }, { writeFails: () => true })
    await expect(writeGlobal(db, { paused: true })).rejects.toThrow()
  })
})
