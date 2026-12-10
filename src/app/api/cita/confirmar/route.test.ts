import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mb = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => ({
  removeAppointment: (...a: unknown[]) => mb.fn(...a),
  confirmAppointment: (...a: unknown[]) => mb.fn(...a),
}))
const helper = vi.hoisted(() => ({ actOnSiteBooking: vi.fn() }))
vi.mock('@/lib/booking/pairLookup', () => helper)
vi.mock('@/lib/orders/pipeline', () => ({ ordersAdminClient: () => ({}) }))

import { GET } from './route'

const call = (id: string) => GET(new NextRequest(`https://site.example/api/cita/confirmar?id=${id}`))
const location = (res: Response) => res.headers.get('location') ?? ''

describe('cita/confirmar', () => {
  beforeEach(() => vi.clearAllMocks())

  it('wires confirmAppointment into the helper and answers confirmada when it succeeds', async () => {
    helper.actOnSiteBooking.mockImplementation(async (_s: unknown, id: number, act: (n: number) => Promise<boolean>) => act(id))
    mb.fn.mockResolvedValue(true)
    const res = await call('11')
    expect(mb.fn).toHaveBeenCalledWith(11)
    expect(location(res)).toContain('status=confirmada')
  })

  it('answers with the error result when the helper says it failed', async () => {
    helper.actOnSiteBooking.mockResolvedValue(false)
    expect(location(await call('11'))).toContain('status=error')
  })

  it('answers with the error result when the helper throws', async () => {
    helper.actOnSiteBooking.mockRejectedValue(new Error('down'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(location(await call('11'))).toContain('status=error')
    err.mockRestore()
  })
})
