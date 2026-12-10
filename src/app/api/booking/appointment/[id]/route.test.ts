import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const own = vi.hoisted(() => ({ sessionClientId: vi.fn() }))
vi.mock('@/lib/portal/ownClient', () => own)

const target = vi.hoisted(() => ({ rescheduleTarget: vi.fn() }))
vi.mock('@/lib/booking/rescheduleTarget', () => target)

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => ({ stand: 'in' })) }))

// The booking panel on, as the panel is the route's only caller; one test turns it off.
const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))

import { GET } from './route'

const BOOKING = {
  id: 'b1',
  locationId: 1,
  locationName: 'Costa del Este',
  appointmentStart: '2026-12-20T15:00:00-05:00',
  services: [{ sessionTypeId: 7, name: 'Masaje', duration: 60 }],
  staffId: 3,
  therapistName: 'Ana',
  staffRequested: true,
}

const get = (id: string) =>
  GET(new NextRequest(`https://mimosa.example/api/booking/appointment/${id}`), {
    params: Promise.resolve({ id }),
  })

beforeEach(() => {
  flags.bookingPanel = true
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  own.sessionClientId.mockResolvedValue(555)
})

describe('GET /api/booking/appointment/[id] with the booking panel off', () => {
  it('answers 404 and reads neither the session nor the appointment', async () => {
    flags.bookingPanel = false
    const res = await get('9001')
    expect(res.status).toBe(404)
    expect(own.sessionClientId).not.toHaveBeenCalled()
    expect(target.rescheduleTarget).not.toHaveBeenCalled()
  })
})

describe('GET /api/booking/appointment/[id]', () => {
  it('answers 200 with the booking for the signed-in client own appointment', async () => {
    target.rescheduleTarget.mockResolvedValue({ ok: true, booking: BOOKING, appointmentIds: [9001], multiVisit: false })
    const res = await get('9001')
    expect(res.status).toBe(200)
    // Only the booking: neither the ids a replacement cancels nor where the row came from.
    expect(await res.json()).toEqual({ booking: BOOKING })
    const [, appointmentId, clientId, now] = target.rescheduleTarget.mock.calls[0]
    expect(appointmentId).toBe(9001)
    expect(clientId).toBe(555)
    expect(now).toBeInstanceOf(Date)
  })

  it('refuses with 409 multi_visit a day of separate appointments or a couples visit, and sends no booking', async () => {
    target.rescheduleTarget.mockResolvedValue({ ok: true, booking: BOOKING, appointmentIds: [9001], multiVisit: true })
    const res = await get('9001')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ reason: 'multi_visit' })
  })

  it('answers 401 signIn without a session and never looks the appointment up', async () => {
    own.sessionClientId.mockResolvedValue(null)
    const res = await get('9001')
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ signIn: true })
    expect(target.rescheduleTarget).not.toHaveBeenCalled()
  })

  it.each([
    ['not_yours', 403],
    ['paid', 403],
    ['not_found', 404],
    ['started', 409],
  ])('answers %s with %i', async (reason, status) => {
    target.rescheduleTarget.mockResolvedValue({ ok: false, reason })
    const res = await get('9001')
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ reason })
  })

  it.each(['abc', '0', '-4', '1.5', ''])('answers 400 for the id %j before anything else', async (id) => {
    const res = await get(id)
    expect(res.status).toBe(400)
    expect(typeof (await res.json()).error).toBe('string')
    expect(own.sessionClientId).not.toHaveBeenCalled()
    expect(target.rescheduleTarget).not.toHaveBeenCalled()
  })

  it('answers 500 when the linked client cannot be read', async () => {
    own.sessionClientId.mockRejectedValue(new Error('db down'))
    const res = await get('9001')
    expect(res.status).toBe(500)
    expect(typeof (await res.json()).error).toBe('string')
    expect(target.rescheduleTarget).not.toHaveBeenCalled()
  })

  it('answers 500 with a fixed message when the appointment lookup throws', async () => {
    target.rescheduleTarget.mockRejectedValue(new Error('the booking of appointment 9001 could not be read: boom'))
    const res = await get('9001')
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(JSON.stringify(body)).not.toContain('boom')
  })
})
