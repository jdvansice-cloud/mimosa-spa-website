import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { captureLog } from '@/lib/testing/writtenLog'

// Before a booking is made, the route reads the client's record in Mindbody
// and says in the log what it found. The real route, with Mindbody replaced;
// each request stops at the first check after that one (a service with no
// session type). The log names the client by their Mindbody ids alone.

const mindbody = vi.hoisted(() => ({
  getClientWithCustomFields: vi.fn(),
  updateClient: vi.fn(),
  addMultipleAppointments: vi.fn(),
  removeAppointment: vi.fn(),
  getSessionTypes: vi.fn(),
}))
vi.mock('@/lib/booking/mindbody', () => mindbody)

import { POST } from './route'

const CLIENT = {
  Id: '100012345',
  UniqueId: 100012345,
  Active: true,
  FirstName: 'Mariela',
  LastName: 'Quintero',
  Email: 'mariela.quintero@example.com',
  MobilePhone: '50766124546',
}
const PERSONAL = ['Mariela', 'Quintero', 'mariela.quintero', 'example.com', '66124546']

let caller = 0
const book = () =>
  POST(
    new NextRequest('https://mimosa.example/api/mindbody/book', {
      method: 'POST',
      headers: { 'x-forwarded-for': `198.51.100.${++caller}` },
      body: JSON.stringify({ clientId: 100012345, locationId: 1, services: [{}], startDateTime: '2030-01-10T10:00:00' }),
    })
  )

let written: () => string
const expectNothingPersonal = () => {
  for (const piece of PERSONAL) expect(written()).not.toContain(piece)
}
/** The request went past the client check: it was refused by the check that follows it. */
const expectStoppedAtTheServices = async (res: Response) => {
  expect(res.status).toBe(400)
  expect(await res.json()).toEqual({ error: 'Servicio inválido: falta sessionTypeId' })
}

beforeEach(() => {
  for (const fn of Object.values(mindbody)) fn.mockReset()
  written = captureLog()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/mindbody/book, the check of the client', () => {
  it('logs the client it verified by their Mindbody id', async () => {
    mindbody.getClientWithCustomFields.mockResolvedValueOnce(CLIENT)

    await expectStoppedAtTheServices(await book())

    expect(mindbody.getClientWithCustomFields).toHaveBeenCalledWith('100012345')
    expect(written()).toContain('Mindbody client verified:')
    expect(written()).toContain("Id: '100012345'")
    expectNothingPersonal()
  })

  it('logs a client with no name by their Mindbody ids', async () => {
    mindbody.getClientWithCustomFields.mockResolvedValueOnce({ ...CLIENT, FirstName: '', LastName: '' })

    await expectStoppedAtTheServices(await book())

    expect(written()).toContain('BOOKING WARNING: Mindbody client has no name:')
    expect(written()).toContain("Id: '100012345'")
    expectNothingPersonal()
  })

  it('reactivates an inactive client and logs them by their Mindbody ids', async () => {
    mindbody.getClientWithCustomFields.mockResolvedValueOnce({ ...CLIENT, Active: false })
    mindbody.updateClient.mockResolvedValueOnce({})

    await expectStoppedAtTheServices(await book())

    expect(mindbody.updateClient).toHaveBeenCalledWith({ Id: '100012345', Active: true })
    expect(written()).toContain('Client is inactive in Mindbody, attempting reactivation:')
    expect(written()).toContain('UniqueId: 100012345')
    expectNothingPersonal()
  })
})
