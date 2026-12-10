import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { siteBookingRowFor, actOnSiteBooking } from './pairLookup'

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

describe('actOnSiteBooking', () => {
  const single = { confirmation_number: 'MIM-XYZ', is_couples: false, mindbody_appointment_ids: [10, 11], services: [{}, {}], status: 'confirmed' }
  const four = {
    confirmation_number: 'MIM-XYZ', is_couples: true, mindbody_appointment_ids: [1, 2, 3, 4], status: 'confirmed',
    services: ['booker', 'booker', 'companion', 'companion'].map((seat) => ({ seat })),
  }
  const act = vi.fn()
  const calls = () => act.mock.calls.map((c) => c[0])
  const run = (row: unknown, id: number) => actOnSiteBooking(client({ data: row, error: null }), id, act)
  let err: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    act.mockReset()
    act.mockResolvedValue(true)
    err = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('acts on a legacy pair, the asked one first', async () => {
    const pair = { ...ROW, mindbody_appointment_ids: [11, 12] }
    expect(await run(pair, 12)).toBe(true)
    expect(calls()).toEqual([12, 11])
  })
  it('acts on every appointment of a single booking, the asked one first', async () => {
    expect(await run(single, 10)).toBe(true)
    expect(calls()).toEqual([10, 11])
    expect(err).not.toHaveBeenCalled()
  })
  it('acts on four appointments in order 1, 3, 2, 4', async () => {
    expect(await run(four, 1)).toBe(true)
    expect(calls()).toEqual([1, 3, 2, 4])
  })
  it('stays successful and logs id and booking number only when an extra one fails', async () => {
    act.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await run(single, 10)).toBe(true)
    expect(err).toHaveBeenCalledWith(expect.any(String), { appointmentId: 11, confirmationNumber: 'MIM-XYZ' })
  })
  it('stays successful and logs when an extra one throws', async () => {
    act.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('boom'))
    expect(await run(single, 10)).toBe(true)
    expect(err).toHaveBeenCalledWith(expect.any(String), { appointmentId: 11, confirmationNumber: 'MIM-XYZ' })
  })
  it('fails but still attempts the rest when the asked one fails', async () => {
    act.mockResolvedValueOnce(false)
    expect(await run(single, 10)).toBe(false)
    expect(calls()).toEqual([10, 11])
    expect(err).toHaveBeenCalledWith(expect.any(String), { appointmentId: 10, confirmationNumber: 'MIM-XYZ' })
  })
  it('attempts all four, fails, and logs the one that failed when the other seat treatment fails', async () => {
    act.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await run(four, 1)).toBe(false)
    expect(calls()).toEqual([1, 3, 2, 4])
    expect(err).toHaveBeenCalledWith(expect.any(String), { appointmentId: 3, confirmationNumber: 'MIM-XYZ' })
  })
  it('acts on the asked one only when the row is not a site row', async () => {
    expect(await run(null, 11)).toBe(true)
    expect(calls()).toEqual([11])
  })
  it('acts on the asked one only, and logs its id, when the lookup throws', async () => {
    const down = client({ data: null, error: { message: 'down' } })
    expect(await actOnSiteBooking(down, 11, act)).toBe(true)
    expect(calls()).toEqual([11])
    expect(err).toHaveBeenCalledWith('Cita link: the pair lookup failed', { appointmentId: 11 })
  })
  it('does not look anything up for an id that is not a number', async () => {
    const seen: unknown[] = []
    await actOnSiteBooking(client({ data: single, error: null }, seen), NaN, act)
    expect(seen).toEqual([])
    expect(calls()).toEqual([NaN])
  })
})
