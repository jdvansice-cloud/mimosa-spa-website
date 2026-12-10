import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mb = vi.hoisted(() => ({ act: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => ({
  removeAppointment: (...a: unknown[]) => mb.act(...a),
  confirmAppointment: (...a: unknown[]) => mb.act(...a),
}))
const pair = vi.hoisted(() => ({ pairIdsFor: vi.fn() }))
vi.mock('@/lib/booking/pairLookup', () => pair)
vi.mock('@/lib/orders/pipeline', () => ({ ordersAdminClient: () => ({}) }))

import { GET } from './route'

const call = (id: string) => GET(new NextRequest(`https://site.example/api/cita/confirmar?id=${id}`))
const location = (res: Response) => res.headers.get('location') ?? ''

describe('cita/confirmar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mb.act.mockResolvedValue(true)
    pair.pairIdsFor.mockResolvedValue(null)
  })

  it('acts on both appointments of a pair, the asked one first', async () => {
    pair.pairIdsFor.mockResolvedValue([11, 12])
    const res = await call('11')
    expect(mb.act.mock.calls.map((c) => c[0])).toEqual([11, 12])
    expect(location(res)).toContain('status=confirmada')
  })

  it('answers with the error result when the second one fails', async () => {
    pair.pairIdsFor.mockResolvedValue([11, 12])
    mb.act.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const res = await call('11')
    expect(mb.act).toHaveBeenCalledTimes(2)
    expect(location(res)).toContain('status=error')
  })

  it('acts on the asked one only when the row is not a pair the site made', async () => {
    const res = await call('11')
    expect(mb.act.mock.calls.map((c) => c[0])).toEqual([11])
    expect(location(res)).toContain('status=confirmada')
  })

  it('acts on the asked one only, and logs its id, when the lookup throws', async () => {
    pair.pairIdsFor.mockRejectedValue(new Error('down'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call('11')
    expect(mb.act.mock.calls.map((c) => c[0])).toEqual([11])
    expect(location(res)).toContain('status=confirmada')
    expect(err).toHaveBeenCalledWith('Cita link: the pair lookup failed', { appointmentId: 11 })
    err.mockRestore()
  })

  it('does not look anything up for an id that is not a number', async () => {
    await call('abc')
    expect(pair.pairIdsFor).not.toHaveBeenCalled()
  })
})
