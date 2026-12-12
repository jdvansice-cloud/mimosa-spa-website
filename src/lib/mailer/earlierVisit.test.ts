import { beforeEach, describe, expect, it, vi } from 'vitest'

const mb = vi.hoisted(() => ({ getClientVisits: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => ({ getClientVisits: (...a: unknown[]) => mb.getClientVisits(...a) }))

import { hasEarlierVisit, visitCounts } from './earlierVisit'

const visit = (AppointmentStatus: string | null | undefined, SignedIn = false) => ({ AppointmentStatus, SignedIn })
const page = (visits: unknown[], TotalResults = visits.length) => ({ visits, pagination: { TotalResults } })

// Braces: a function returned from beforeEach is run as its teardown.
beforeEach(() => {
  mb.getClientVisits.mockReset()
})

describe('visitCounts', () => {
  it('a Completed or Arrived appointment counts, whatever the sign-in', () => {
    expect(visitCounts(visit('Completed'))).toBe(true)
    expect(visitCounts(visit('Arrived'))).toBe(true)
  })
  it('booked, confirmed, cancelled, late-cancelled and no-show ones do not, even signed in', () => {
    for (const s of ['Booked', 'Confirmed', 'Requested', 'Cancelled', 'LateCancelled', 'NoShow']) {
      expect(visitCounts(visit(s, true))).toBe(false)
    }
  })
  it('a visit without an appointment status counts when the client was signed in', () => {
    expect(visitCounts(visit(undefined, true))).toBe(true)
    expect(visitCounts(visit(null, true))).toBe(true)
    expect(visitCounts(visit('', true))).toBe(true)
    expect(visitCounts(visit('None', true))).toBe(true)
    expect(visitCounts(visit(undefined, false))).toBe(false)
    expect(visitCounts(visit('None', false))).toBe(false)
  })
})

describe('hasEarlierVisit', () => {
  it('asks Mindbody for the visits up to the day before the appointment', async () => {
    mb.getClientVisits.mockResolvedValue(page([visit('Completed')]))
    expect(await hasEarlierVisit(100012345, '2026-12-17')).toBe(true)
    expect(mb.getClientVisits).toHaveBeenCalledWith({
      clientId: '100012345',
      startDate: '2010-01-01',
      endDate: '2026-12-16',
      limit: 200,
      offset: 0,
    })
  })

  it('the day before the first of a month or year', async () => {
    mb.getClientVisits.mockResolvedValue(page([]))
    await hasEarlierVisit('7', '2027-01-01')
    expect(mb.getClientVisits.mock.calls[0][0]).toMatchObject({ endDate: '2026-12-31' })
  })

  it('no visits: false', async () => {
    mb.getClientVisits.mockResolvedValue(page([], 0))
    expect(await hasEarlierVisit(1, '2026-12-17')).toBe(false)
    expect(mb.getClientVisits).toHaveBeenCalledTimes(1)
  })

  it('only cancelled and no-show visits: false', async () => {
    mb.getClientVisits.mockResolvedValue(page([visit('Cancelled'), visit('NoShow'), visit('LateCancelled')]))
    expect(await hasEarlierVisit(1, '2026-12-17')).toBe(false)
  })

  it('pages on while the first page has none that count and more exist', async () => {
    const noShows = Array.from({ length: 200 }, () => visit('NoShow'))
    mb.getClientVisits.mockResolvedValueOnce(page(noShows, 250)).mockResolvedValueOnce(page([visit('Arrived')], 250))
    expect(await hasEarlierVisit(1, '2026-12-17')).toBe(true)
    expect(mb.getClientVisits).toHaveBeenCalledTimes(2)
    expect(mb.getClientVisits.mock.calls[1][0]).toMatchObject({ offset: 200, limit: 200 })
  })

  it('stops at the last page, and at an empty page whatever the total says', async () => {
    mb.getClientVisits.mockResolvedValueOnce(page(Array.from({ length: 200 }, () => visit('Cancelled')), 999)).mockResolvedValueOnce(page([], 999))
    expect(await hasEarlierVisit(1, '2026-12-17')).toBe(false)
    expect(mb.getClientVisits).toHaveBeenCalledTimes(2)
  })

  it('a Mindbody failure is thrown, never read as "no visit"', async () => {
    mb.getClientVisits.mockRejectedValue(new Error('Mindbody API error: 503'))
    await expect(hasEarlierVisit(1, '2026-12-17')).rejects.toThrow('503')
  })
})
