import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { couplesTreatmentIds, isMissingColumn } from './couplesSettings'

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
