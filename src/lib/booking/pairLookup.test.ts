import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { pairIdsFor } from './pairLookup'

function client(result: { data: unknown; error: unknown }, seen: unknown[] = []) {
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.contains = (...a: unknown[]) => { seen.push(['contains', ...a]); return chain }
  chain.eq = (...a: unknown[]) => { seen.push(['eq', ...a]); return chain }
  chain.limit = () => chain
  chain.maybeSingle = async () => result
  return { from: (t: string) => { seen.push(['from', t]); return chain } } as unknown as SupabaseClient
}

const PAIR = {
  confirmation_number: 'MIM-ABC', is_couples: true, mindbody_appointment_ids: [11, 12],
  services: [{ seat: 'booker' }, { seat: 'companion' }],
}

describe('pairIdsFor', () => {
  it('gives both ids of a pair the site made, and looks the id up as a number', async () => {
    const seen: unknown[] = []
    expect(await pairIdsFor(client({ data: PAIR, error: null }, seen), 11)).toEqual([11, 12])
    expect(seen).toContainEqual(['contains', 'mindbody_appointment_ids', [11]])
    expect(seen).toContainEqual(['eq', 'status', 'confirmed'])
  })
  it('gives null for an MB- row holding the id', async () => {
    const row = { ...PAIR, confirmation_number: 'MB-1', services: [{}, {}] }
    expect(await pairIdsFor(client({ data: row, error: null }), 11)).toBeNull()
  })
  it('gives null when no row holds it', async () => {
    expect(await pairIdsFor(client({ data: null, error: null }), 11)).toBeNull()
  })
  it('rejects when the read fails', async () => {
    await expect(pairIdsFor(client({ data: null, error: { message: 'down' } }), 11)).rejects.toBeTruthy()
  })
})
