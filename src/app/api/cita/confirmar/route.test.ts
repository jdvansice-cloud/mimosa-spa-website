import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mb = vi.hoisted(() => ({ act: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => ({
  removeAppointment: (...a: unknown[]) => mb.act(...a),
  confirmAppointment: (...a: unknown[]) => mb.act(...a),
}))
const lookup = vi.hoisted(() => ({ siteBookingRowFor: vi.fn() }))
vi.mock('@/lib/booking/pairLookup', () => lookup)
vi.mock('@/lib/orders/pipeline', () => ({ ordersAdminClient: () => ({}) }))

import { GET } from './route'

const call = (id: string) => GET(new NextRequest(`https://site.example/api/cita/confirmar?id=${id}`))
const location = (res: Response) => res.headers.get('location') ?? ''
const calls = () => mb.act.mock.calls.map((c) => c[0])
const row = (ids: number[], extra: Record<string, unknown> = {}) => ({
  confirmation_number: 'MIM-XYZ', is_couples: false, mindbody_appointment_ids: ids,
  services: ids.map(() => ({})), status: 'confirmed', ...extra,
})
const four = row([1, 2, 3, 4], {
  is_couples: true,
  services: ['booker', 'booker', 'companion', 'companion'].map((seat) => ({ seat })),
})

describe('cita/confirmar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mb.act.mockResolvedValue(true)
    lookup.siteBookingRowFor.mockResolvedValue(null)
  })

  it('acts on a legacy pair, the asked one first', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(row([11, 12], { is_couples: true, services: [{ seat: 'booker' }, { seat: 'companion' }] }))
    const res = await call('12')
    expect(calls()).toEqual([12, 11])
    expect(location(res)).toContain('status=confirmada')
  })

  it('acts on every appointment of a single booking, the asked one first', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(row([10, 11]))
    const res = await call('10')
    expect(calls()).toEqual([10, 11])
    expect(location(res)).toContain('status=confirmada')
  })

  it('answers success, and logs the id and booking number only, when an extra appointment fails', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(row([10, 11]))
    mb.act.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call('10')
    expect(location(res)).toContain('status=confirmada')
    expect(err).toHaveBeenCalledWith(expect.any(String), { appointmentId: 11, confirmationNumber: 'MIM-XYZ' })
    err.mockRestore()
  })

  it('answers success when an extra appointment throws', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(row([10, 11]))
    mb.act.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('boom'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call('10')
    expect(location(res)).toContain('status=confirmada')
    err.mockRestore()
  })

  it('answers with the error when the asked appointment fails', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(row([10, 11]))
    mb.act.mockResolvedValueOnce(false)
    const res = await call('10')
    expect(location(res)).toContain('status=error')
  })

  it('acts on four appointments in order 1, 3, 2, 4', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(four)
    const res = await call('1')
    expect(calls()).toEqual([1, 3, 2, 4])
    expect(location(res)).toContain('status=confirmada')
  })

  it('answers with the error and stops when the other seat treatment fails', async () => {
    lookup.siteBookingRowFor.mockResolvedValue(four)
    mb.act.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const res = await call('1')
    expect(calls()).toEqual([1, 3])
    expect(location(res)).toContain('status=error')
  })

  it('acts on the asked one only when the row is not a site row', async () => {
    const res = await call('11')
    expect(calls()).toEqual([11])
    expect(location(res)).toContain('status=confirmada')
  })

  it('acts on the asked one only, and logs its id, when the lookup throws', async () => {
    lookup.siteBookingRowFor.mockRejectedValue(new Error('down'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call('11')
    expect(calls()).toEqual([11])
    expect(location(res)).toContain('status=confirmada')
    expect(err).toHaveBeenCalledWith('Cita link: the pair lookup failed', { appointmentId: 11 })
    err.mockRestore()
  })

  it('does not look anything up for an id that is not a number', async () => {
    await call('abc')
    expect(lookup.siteBookingRowFor).not.toHaveBeenCalled()
  })
})
