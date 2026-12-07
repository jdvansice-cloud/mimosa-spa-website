import { describe, expect, it } from 'vitest'
import { PANAMA_TZ } from './constants'
import { saleSpaClock, saleSpaHour } from './saleTime'

describe("the time on the spa's clock of a stored sale", () => {
  // Stored values as Mindbody gave them for 6 Dec 2026 (read on 7 Dec 2026).
  it.each([
    ['2026-12-06T14:48:17', '09:48:17'], // the day's first sale, 136588
    ['2026-12-06T23:25:19', '18:25:19'], // the last one at a desk, 136716
    ['2026-12-06T00:11:20', '19:11:20'], // online that evening, 136717: 7 Dec 00:11 in UTC
    ['2026-12-06T03:16:07', '22:16:07'], // online that night, 136718
    ['2026-12-06T04:59:59', '23:59:59'],
    ['2026-12-06T05:00:00', '00:00:00'],
    ['2026-12-06T06:40:00', '01:40:00'],
  ])('%s is %s', (stored, clock) => {
    expect(saleSpaClock(stored)).toBe(clock)
  })

  it('gives the hour as a number', () => {
    expect(saleSpaHour('2026-12-06T14:48:17')).toBe(9)
    expect(saleSpaHour('2026-12-06T03:16:07')).toBe(22)
    expect(saleSpaHour('2026-12-06T05:00:00')).toBe(0)
  })

  it('agrees with the time zone database for Panama in January and in July (no daylight saving)', () => {
    for (const day of ['2026-01-15', '2026-07-15']) {
      for (const time of ['02:30:00', '12:00:00', '23:45:10']) {
        const clock = new Intl.DateTimeFormat('en-GB', {
          timeZone: PANAMA_TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
        }).format(new Date(`${day}T${time}Z`))
        expect(saleSpaClock(`${day}T${time}`), `${day} ${time}`).toBe(clock)
      }
    }
  })
})
