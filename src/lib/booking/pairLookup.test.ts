import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { siteBookingRowFor } from './pairLookup'

function client(result: { data: unknown; error: unknown }, seen: unknown[] = []) {
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.contains = (...a: unknown[]) => { seen.push(['contains', ...a]); return chain }
  chain.eq = (...a: unknown[]) => { seen.push(['eq', ...a]); return chain }
  chain.limit = () => chain
  chain.maybeSingle = async () => result
  return { from: (t: string) => { seen.push(['from', t]); return chain } } as unknown as SupabaseClient
}

const ROW = {
  confirmation_number: 'MIM-ABC', is_couples: true, mindbody_appointment_ids: [11, 12],
  services: [{ seat: 'booker' }, { seat: 'companion' }], status: 'confirmed',
}

describe('siteBookingRowFor', () => {
  it('gives the confirmed row holding the id, looked up as a number', async () => {
    const seen: unknown[] = []
    expect(await siteBookingRowFor(client({ data: ROW, error: null }, seen), 11)).toEqual(ROW)
    expect(seen).toContainEqual(['contains', 'mindbody_appointment_ids', [11]])
    expect(seen).toContainEqual(['eq', 'status', 'confirmed'])
  })
  it('gives null when no row holds it', async () => {
    expect(await siteBookingRowFor(client({ data: null, error: null }), 11)).toBeNull()
  })
  it('rejects when the read fails', async () => {
    await expect(siteBookingRowFor(client({ data: null, error: { message: 'down' } }), 11)).rejects.toBeTruthy()
  })
})
