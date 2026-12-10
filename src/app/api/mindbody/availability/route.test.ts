process.env.TZ = 'UTC' // Vercel runs in UTC; the route parses Mindbody local times as server-local
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mb = vi.hoisted(() => ({
  getStaff: vi.fn(),
  getScheduleItems: vi.fn(),
  getBookableItems: vi.fn(),
  getStaffAppointmentAvailability: vi.fn(),
}))
vi.mock('@/lib/booking/mindbody', () => mb)
vi.mock('@/lib/booking/eligibility', () => ({ getV1EligibleResourcesPerService: vi.fn() }))
vi.mock('@/lib/booking/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  getClientIdentifier: () => 'test',
  RATE_LIMIT_STANDARD: {},
}))
import { NextRequest } from 'next/server'
import { GET } from './route'

const req = (q: string) => new NextRequest(`http://x/api/mindbody/availability?${q}`)
const QUERY = 'locationId=1&serviceIds=5&startDate=2026-12-10&endDate=2026-12-11&duration=60'

const slot = (time: string, displayTime: string, ids: number[]) => ({
  time,
  displayTime,
  available: true,
  availableStaffIds: ids,
})
const both = [11, 12]

const scheduleFixture = () => [
  {
    Id: 11,
    FirstName: 'Ana',
    LastName: 'Uno',
    Appointments: [
      { Id: 1, StartDateTime: '2026-12-10T10:00:00', EndDateTime: '2026-12-10T11:00:00', Status: 'Booked' },
    ],
    Availabilities: [
      { Id: 101, StartDateTime: '2026-12-10T09:00:00', EndDateTime: '2026-12-10T17:00:00' },
      { Id: 102, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T13:00:00' },
    ],
    Unavailabilities: [],
  },
  {
    Id: 12,
    FirstName: 'Bea',
    LastName: 'Dos',
    Appointments: [],
    Availabilities: [
      { Id: 201, StartDateTime: '2026-12-10T09:00:00', EndDateTime: '2026-12-10T17:00:00' },
      { Id: 202, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T13:00:00' },
    ],
    Unavailabilities: [{ Id: 1, StartDateTime: '2026-12-10T12:00:00', EndDateTime: '2026-12-10T14:00:00' }],
  },
]

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T13:00:00Z')) // 8:00 in Panama
})
afterAll(() => vi.useRealTimers())
beforeEach(() => {
  Object.values(mb).forEach(f => f.mockReset())
  mb.getStaff.mockResolvedValue([{ Id: 11 }, { Id: 12 }])
  mb.getScheduleItems.mockResolvedValue(scheduleFixture())
  mb.getBookableItems.mockResolvedValue([])
  mb.getStaffAppointmentAvailability.mockResolvedValue([])
})

describe('GET /api/mindbody/availability', () => {
  it('answers the slots of the schedule fixture', async () => {
    const res = await GET(req(QUERY))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.availableDates).toEqual([
      {
        date: '2026-12-10',
        displayDate: 'Jueves, 10 de Diciembre',
        hasAvailability: true,
        slotsCount: 15,
        slots: [
          slot('09:00', '9:00 AM', both),
          slot('09:30', '9:30 AM', [12]),
          slot('10:00', '10:00 AM', [12]),
          slot('10:30', '10:30 AM', [12]),
          slot('11:00', '11:00 AM', both),
          slot('11:30', '11:30 AM', [11]),
          slot('12:00', '12:00 PM', [11]),
          slot('12:30', '12:30 PM', [11]),
          slot('13:00', '1:00 PM', [11]),
          slot('13:30', '1:30 PM', [11]),
          slot('14:00', '2:00 PM', both),
          slot('14:30', '2:30 PM', both),
          slot('15:00', '3:00 PM', both),
          slot('15:30', '3:30 PM', both),
          slot('16:00', '4:00 PM', both),
        ],
      },
      {
        date: '2026-12-11',
        displayDate: 'Viernes, 11 de Diciembre',
        hasAvailability: true,
        slotsCount: 7,
        slots: [
          slot('09:00', '9:00 AM', both),
          slot('09:30', '9:30 AM', both),
          slot('10:00', '10:00 AM', both),
          slot('10:30', '10:30 AM', both),
          slot('11:00', '11:00 AM', both),
          slot('11:30', '11:30 AM', both),
          slot('12:00', '12:00 PM', both),
        ],
      },
    ])
    expect(body.debug).toEqual({
      requestedSessionTypeIds: [5],
      locationId: 1,
      rawItemsCount: 6,
      staffAvailability: [
        {
          name: 'Ana Uno',
          id: 11,
          workingHours: ['2026-12-10T09:00:00 - 2026-12-10T17:00:00', '2026-12-11T09:00:00 - 2026-12-11T13:00:00'],
          appointments: ['[APPT] 2026-12-10T10:00:00 - 2026-12-10T11:00:00'],
          freeBlocks: [
            '2026-12-10T09:00:00.000Z - 2026-12-10T10:00:00.000Z (60 min)',
            '2026-12-10T11:00:00.000Z - 2026-12-10T17:00:00.000Z (360 min)',
            '2026-12-11T09:00:00.000Z - 2026-12-11T13:00:00.000Z (240 min)',
          ],
        },
        {
          name: 'Bea Dos',
          id: 12,
          workingHours: ['2026-12-10T09:00:00 - 2026-12-10T17:00:00', '2026-12-11T09:00:00 - 2026-12-11T13:00:00'],
          appointments: ['[BLOCKED] 2026-12-10T12:00:00 - 2026-12-10T14:00:00'],
          freeBlocks: [
            '2026-12-10T09:00:00.000Z - 2026-12-10T12:00:00.000Z (180 min)',
            '2026-12-10T14:00:00.000Z - 2026-12-10T17:00:00.000Z (180 min)',
            '2026-12-11T09:00:00.000Z - 2026-12-11T13:00:00.000Z (240 min)',
          ],
        },
      ],
      roomsAwareAvailability: false,
      v1EligibleResourceCount: 0,
      resourcesWithObservedAppointments: 0,
    })
  })

  it('falls back to bookable items when the schedule has nobody', async () => {
    mb.getScheduleItems.mockResolvedValue([])
    mb.getBookableItems.mockResolvedValue([
      {
        Id: 9,
        StartDateTime: '2026-12-11T09:00:00',
        EndDateTime: '2026-12-11T11:00:00',
        Staff: { Id: 11, FirstName: 'Ana', LastName: 'Uno' },
        Location: { Id: 1, Name: 'L' },
        SessionType: { Id: 5, Name: 'S' },
      },
    ])
    const body = await (await GET(req(QUERY))).json()
    expect(body.availableDates).toEqual([
      {
        date: '2026-12-11',
        displayDate: 'Viernes, 11 de Diciembre',
        hasAvailability: true,
        slotsCount: 3,
        slots: [slot('09:00', '9:00 AM', [11]), slot('09:30', '9:30 AM', [11]), slot('10:00', '10:00 AM', [11])],
      },
    ])
    expect(mb.getBookableItems).toHaveBeenCalledTimes(1)
  })

  it('keeps the staff processed before a malformed record', async () => {
    const [ana, bea] = scheduleFixture()
    // nothing blocked, so the Invalid Date reaches toISOString and throws mid-loop
    bea.Unavailabilities = []
    bea.Availabilities = [{ Id: 201, StartDateTime: 'not a date', EndDateTime: '2026-12-10T17:00:00' }]
    mb.getScheduleItems.mockResolvedValue([ana, bea])
    const body = await (await GET(req(QUERY))).json()
    expect(body.availableDates.map((d: { date: string }) => d.date)).toEqual(['2026-12-10', '2026-12-11'])
    expect(body.availableDates[0].slots[0]).toMatchObject({ time: '09:00', availableStaffIds: [11] })
    expect(body.debug.rawItemsCount).toBe(3)
    expect(body.debug.staffAvailability).toEqual([])
    expect(mb.getBookableItems).not.toHaveBeenCalled()
  })

  it('400s without serviceIds', async () => {
    const res = await GET(req('locationId=1&startDate=2026-12-10&endDate=2026-12-11'))
    expect(res.status).toBe(400)
  })
})
