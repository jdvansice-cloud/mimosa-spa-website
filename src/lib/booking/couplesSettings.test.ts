import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { couplesTreatmentIds, isMissingColumn, saveTreatmentSettings } from './couplesSettings'

function stub(result: { data?: unknown; error?: unknown }) {
  return {
    from: () => ({ select: () => ({ eq: () => Promise.resolve(result) }) }),
  } as unknown as SupabaseClient
}

describe('isMissingColumn', () => {
  it('knows the two missing-column codes', () => {
    expect(isMissingColumn({ code: '42703' })).toBe(true)
    expect(isMissingColumn({ code: 'PGRST204' })).toBe(true)
    expect(isMissingColumn({ code: '57014' })).toBe(false)
    expect(isMissingColumn(null)).toBe(false)
    expect(isMissingColumn(undefined)).toBe(false)
  })
})

describe('couplesTreatmentIds', () => {
  it('returns the ticked Mindbody ids as numbers', async () => {
    const rows = [{ mindbody_service_id: 12 }, { mindbody_service_id: '34' }]
    expect(await couplesTreatmentIds(stub({ data: rows, error: null }))).toEqual([12, 34])
  })

  it('drops anything that is not a positive whole number', async () => {
    const rows = [
      { mindbody_service_id: null },
      { mindbody_service_id: 'abc' },
      { mindbody_service_id: 0 },
      { mindbody_service_id: 1.5 },
      { mindbody_service_id: 7 },
    ]
    expect(await couplesTreatmentIds(stub({ data: rows, error: null }))).toEqual([7])
  })

  it('is empty while the column does not exist yet', async () => {
    expect(await couplesTreatmentIds(stub({ data: null, error: { code: '42703' } }))).toEqual([])
  })

  it('throws on any other read error', async () => {
    await expect(
      couplesTreatmentIds(stub({ data: null, error: { code: '57014', message: 'timeout' } }))
    ).rejects.toThrow('timeout')
  })
})

function upsertStub(answers: Array<{ data?: unknown; error?: unknown }>) {
  const calls: Array<{ rows: Array<Record<string, unknown>>; options: unknown }> = []
  const supabase = {
    from: () => ({
      upsert: (rows: Array<Record<string, unknown>>, options: unknown) => {
        calls.push({ rows, options })
        const answer = answers[calls.length - 1] ?? { data: [], error: null }
        return { select: () => Promise.resolve({ data: null, error: null, ...answer }) }
      },
    }),
  } as unknown as SupabaseClient
  return { supabase, calls }
}

describe('saveTreatmentSettings', () => {
  const rows = [
    { mindbody_service_id: 1, is_visible: true, couples_enabled: true },
    { mindbody_service_id: 2, is_visible: false, couples_enabled: false },
  ]

  it('writes once with couples_enabled when the column exists', async () => {
    const { supabase, calls } = upsertStub([{ data: [{ id: 'a' }], error: null }])
    const result = await saveTreatmentSettings(supabase, rows)
    expect(calls).toHaveLength(1)
    expect(calls[0].rows.every(r => 'couples_enabled' in r)).toBe(true)
    expect(calls[0].options).toEqual({ onConflict: 'mindbody_service_id', ignoreDuplicates: false })
    expect(result).toEqual({ data: [{ id: 'a' }], error: null, couplesPending: false })
  })

  it('writes again without couples_enabled when the column is missing', async () => {
    const { supabase, calls } = upsertStub([
      { data: null, error: { code: 'PGRST204', message: 'no column' } },
      { data: [{ id: 'b' }], error: null },
    ])
    const result = await saveTreatmentSettings(supabase, rows)
    expect(calls).toHaveLength(2)
    expect(calls[1].rows.some(r => 'couples_enabled' in r)).toBe(false)
    expect(calls[1].rows[0]).toMatchObject({ mindbody_service_id: 1, is_visible: true })
    expect(result.error).toBeNull()
    expect(result.couplesPending).toBe(true)
    expect(result.data).toEqual([{ id: 'b' }])
  })

  it('does not write again on any other error', async () => {
    const { supabase, calls } = upsertStub([{ data: null, error: { code: '23505', message: 'x' } }])
    const result = await saveTreatmentSettings(supabase, rows)
    expect(calls).toHaveLength(1)
    expect(result.error).toEqual({ code: '23505', message: 'x' })
    expect(result.couplesPending).toBe(false)
  })
})
